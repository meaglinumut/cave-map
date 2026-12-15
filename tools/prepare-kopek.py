"""Generate public pilot assets without modifying the source survey or KMZ.

Run with QGIS Python (GDAL, NumPy, Shapely). Pass the public GLO-30 GeoTIFF
downloaded outside the repository. Optionally pass a saved Overpass response.
"""
import argparse
import json
import math
import xml.etree.ElementTree as ET
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from osgeo import gdal, osr
from shapely.geometry import LineString, Point, Polygon, mapping
from shapely.ops import polygonize, unary_union

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'viewer/data/kopek'
MANIFEST = json.loads((OUT / 'manifest.json').read_text(encoding='utf-8'))
SURVEY = json.loads((ROOT / 'kopek.json').read_text(encoding='utf-8'))
GLO_URL = 'https://registry.opendata.aws/copernicus-dem/'
CONTEXT_IDS = {'node': {1909617528, 14266080199, 14266828483, 14266891144},
               'way': {180538187, 180538190, 1394170258, 1394170259, 1394170260, 48700245,
                       1567565002, 1567565003}}


def write(name, value):
    (OUT / name).write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False) + '\n', encoding='utf-8')


def route(kmz):
    with ZipFile(kmz) as archive:
        root = ET.fromstring(archive.read('doc.kml'))
    lines = root.findall('.//{*}LineString/{*}coordinates')
    if len(lines) != 1:
        raise ValueError('Expected exactly one KMZ LineString')
    points = [list(map(float, item.split(','))) for item in lines[0].text.split()]
    points.reverse()
    write('route.geojson', {'type': 'FeatureCollection', 'features': [
        {'type': 'Feature', 'properties': {'name': 'Kamp yolu', 'altitudeMode': 'clampToGround'},
         'geometry': {'type': 'LineString', 'coordinates': points}},
        {'type': 'Feature', 'properties': {'name': '2026 Kamp', 'verifiedBy': 'BÜMAK / kullanıcı', 'symbol': 'tent'},
         'geometry': {'type': 'Point', 'coordinates': points[0]}}
    ]})


def terrain(source, product):
    gdal.UseExceptions()
    frame = MANIFEST['frame']
    projection = osr.SpatialReference()
    projection.ImportFromProj4(f"+proj=aeqd +lat_0={frame['latitude']} +lon_0={frame['longitude']} +R={frame['radius']} +units=m +no_defs")
    raster = gdal.Open(str(source))
    srs = raster.GetSpatialRef()
    if not srs or (not srs.IsProjected() and not srs.IsGeographic()):
        raise ValueError('The clipped GeoTIFF must contain a supported horizontal CRS')
    if srs.IsCompound() or srs.GetAxesCount() != 2:
        raise ValueError('Provide a raster with a 2D horizontal CRS and document the product vertical datum separately')
    west, south, east, north = MANIFEST['terrain']['extent']
    step = 30
    cols, rows = math.ceil((east - west) / step) + 1, math.ceil((north - south) / step) + 1
    bounds = (west - step / 2, north - (rows - 0.5) * step, west + (cols - 0.5) * step, north + step / 2)
    nodata = raster.GetRasterBand(1).GetNoDataValue()
    warped = gdal.Warp('', raster, format='MEM', dstSRS=projection.ExportToWkt(), outputBounds=bounds,
                       xRes=step, yRes=step, outputType=gdal.GDT_Float32, resampleAlg='bilinear',
                       srcNodata=-9999 if nodata is None else nodata, dstNodata=-9999)
    a = warped.ReadAsArray()
    local = MANIFEST['terrain']['localGrid']
    local_dem = np.array(SURVEY['z']).reshape(local['rows'], local['cols'])
    x = local['west'] + (np.arange(local['cols']) + 0.5) * local['width'] / local['cols']
    y = local['north'] - (np.arange(local['rows']) + 0.5) * local['height'] / local['rows']
    col, row = np.meshgrid((x - west) / step, (north - y) / step)
    ci, ri = col.astype(int), row.astype(int)
    dc, dr = col - ci, row - ri
    nearby = np.stack([a[ri, ci], a[ri, ci + 1], a[ri + 1, ci], a[ri + 1, ci + 1]])
    estimate = (nearby * np.stack([(1-dc)*(1-dr), dc*(1-dr), (1-dc)*dr, dc*dr])).sum(axis=0)
    diff = (local_dem - estimate)[(nearby != -9999).all(axis=0)]
    vertical, source_url, attribution = ('EGM96','https://www.eorc.jaxa.jp/ALOS/en/aw3d30/terms.htm','ALOS World 3D-30m (AW3D30), JAXA') if product=='alos' else (
        'EGM2008',GLO_URL,'Produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.')
    target = OUT / 'terrain'
    target.mkdir(exist_ok=True)
    nodata = -32768
    np.where(a == -9999, nodata, np.rint(a)).astype('<i2').tofile(target / 'outer.i16')
    write('terrain/outer.json', {'data': 'outer.i16', 'cols': a.shape[1], 'rows': a.shape[0], 'west': west,
          'north': north, 'step': step, 'nodata': nodata, 'vertical': vertical, 'source': source_url,
          'attribution': attribution, 'product':product,
          'verticalBasis':('EGM96, AW3D30 ürün tanımına dayanır. Girdi GeoTIFF’inde ayrı düşey CRS bulunmuyor.' if product=='alos' else 'EGM2008, GLO-30 ürün tanımına dayanır.'),
          'overlap': {'count': int(diff.size), 'median': round(float(np.median(diff)), 2),
                      'rmse': round(float(np.sqrt(np.mean(diff**2))), 2)}})


def cave_points(source):
    root=ET.parse(source).getroot()
    features=[]
    for mark in root.findall('.//{*}Placemark'):
        point=mark.find('.//{*}Point/{*}coordinates')
        name=(mark.findtext('./{*}name') or '').strip()
        if point is None or not name or name.casefold()=='Köpek Düdeni'.casefold():
            continue
        lon,lat=map(float,point.text.strip().split(',')[:2])
        if not (-180<=lon<=180 and -90<=lat<=90):
            raise ValueError(f'Invalid KML point: {name}')
        features.append({'type':'Feature','properties':{'name':name},
                         'geometry':{'type':'Point','coordinates':[lon,lat]}})
    write('bolkar-caves.geojson',{'type':'FeatureCollection','name':'Bolkar 2026 mağara noktaları','features':features})


def osm(source, area):
    result = json.loads(source.read_text(encoding='utf-8'))
    if result.get('remark'):
        raise ValueError(result['remark'])
    stamp = result['osm3s']['timestamp_osm_base']
    elements = list(result['elements'])
    if area:
        from datetime import datetime, timezone
        stamp_context = datetime.fromtimestamp(area.stat().st_mtime,timezone.utc).isoformat(timespec='seconds')
        extra = json.loads(area.read_text(encoding='utf-8'))['elements']
        nodes = {item['id']:item for item in extra if item['type']=='node'}
        existing = {(item['type'],item['id']) for item in elements}
        for item in extra:
            if item['id'] not in CONTEXT_IDS.get(item['type'],set()) or (item['type'],item['id']) in existing:
                continue
            if item['type']=='way':
                if not all(node in nodes for node in item['nodes']):
                    continue
                item['geometry']=[{'lat':nodes[n]['lat'],'lon':nodes[n]['lon']} for n in item['nodes']]
            item['dataDate']=stamp_context
            elements.append(item)
    features = []
    lakes = set()
    for item in elements:
        tags = item.get('tags', {})
        name = tags.get('name:tr') or tags.get('name')
        name_key = (name or '').lower().replace(' ', '').replace('ı', 'i').replace('̇','').replace('ö','o').replace('ç','c')
        coords = lambda sequence: [(p['lon'],p['lat']) for p in sequence]
        geometry = None
        if tags.get('natural') == 'water' and name_key in {'karagol','ciniligol','cinigol','ciniligolu'}:
            lake = 'Karagöl' if name_key == 'karagol' else 'Çiniligöl'
            if item['type'] == 'way':
                ring = coords(item.get('geometry', []))
                if len(ring) > 3 and ring[0] == ring[-1]:
                    geometry = Polygon(ring)
            elif item['type'] == 'relation':
                boundary = lambda role: unary_union([LineString(coords(member['geometry'])) for member in item['members']
                  if member.get('role','outer') == role and len(member.get('geometry', [])) >= 2])
                geometry = unary_union(list(polygonize(boundary('outer')))).difference(unary_union(list(polygonize(boundary('inner')))))
            if geometry and geometry.is_valid:
                lakes.add(lake)
        elif item['id'] in CONTEXT_IDS['node'] and item['type']=='node' and name and 'lat' in item:
            geometry = Point(item['lon'], item['lat'])
        elif item['type'] == 'node' and (tags.get('mountain_pass') == 'yes' or tags.get('natural') == 'spring') and name:
            geometry = Point(item['lon'], item['lat'])
        elif item['type'] == 'way' and item['id'] in CONTEXT_IDS['way'] and tags.get('highway') in {'path','track','footway','unclassified','service'} and name and len(item.get('geometry', [])) >= 2:
            geometry = LineString(coords(item['geometry']))
        if not geometry or not geometry.is_valid:
            continue
        props = {'name': name, 'osmType': item['type'], 'osmId': item['id'], 'osmTimestamp': item.get('timestamp'),
                 'dataDate': item.get('dataDate',stamp), 'license': 'ODbL-1.0'}
        if geometry.geom_type in {'Polygon', 'MultiPolygon'}:
            props['label'] = list(geometry.representative_point().coords[0])
        elif geometry.geom_type == 'Point':
            if tags.get('natural') == 'peak':
                props['symbol'] = 'summit'
            elif tags.get('natural') == 'spring' or tags.get('amenity') in {'water_point', 'drinking_water'}:
                props['symbol'] = 'water'
        features.append({'type':'Feature','geometry':mapping(geometry),'properties':props})
    if lakes != {'Karagöl','Çiniligöl'}:
        raise ValueError(f'Both verified lake polygons are required. Found: {lakes}')
    write('osm.geojson', {'type':'FeatureCollection','attribution':'© OpenStreetMap contributors','dataDate':stamp,'features':features})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dem', type=Path)
    parser.add_argument('--product', choices=['copernicus','alos'], default='copernicus')
    parser.add_argument('--overpass', type=Path)
    parser.add_argument('--osm-area', type=Path)
    parser.add_argument('--kmz', type=Path)
    parser.add_argument('--cave-kml', type=Path)
    args = parser.parse_args()
    if args.kmz:
        route(args.kmz)
    if args.cave_kml:
        cave_points(args.cave_kml)
    if args.dem:
        terrain(args.dem, args.product)
    if args.overpass:
        osm(args.overpass, args.osm_area)
