"""Fetch a small OSM extract and assess on-demand Esri imagery at pilot test points."""
import argparse
import io
import json
import math
import time
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from PIL import Image, ImageChops, ImageStat

AGENT = 'BUMAK cave-map pilot (https://github.com/meaglinumut/cave-map)'
ORIGIN = 'http://localhost:8765'
AREA = '37.350,34.507,37.450,34.631'
ENDPOINT = 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer'


def request(url, data=None):
    return urlopen(Request(url, data=data, headers={'User-Agent': AGENT, 'Origin': ORIGIN}), timeout=30)


def osm(output):
    query = f'''[out:json][timeout:12];(
      way(id:28978253,279680893);
      node["name"~"Meydan|Medetsiz",i]({AREA});
      node["mountain_pass"="yes"]["name"]({AREA}); node["natural"="spring"]["name"]({AREA});
      way["highway"~"^(path|track|footway|unclassified|service)$"]["name"]({AREA});
    );out meta geom;'''
    for endpoint in ('https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter','https://overpass.private.coffee/api/interpreter'):
        try:
            with request(endpoint + '?' + urlencode({'data':query})) as response:
                result=json.load(response)
            if 'elements' not in result or result.get('remark') or not result['elements']:
                raise ValueError(result.get('remark','No OSM objects'))
            output.write_text(json.dumps(result,ensure_ascii=False),encoding='utf-8')
            print('OSM',len(result['elements']),result['osm3s']['timestamp_osm_base'], [(x['id'],x.get('tags',{}).get('name','')) for x in result['elements']])
            return
        except (OSError,ValueError) as error:
            print('OSM',endpoint,error,flush=True)
            time.sleep(1)
    # OSM's read API preserves the same IDs, timestamps, and original geometry.
    elements=[]
    for id_ in (28978253,279680893):
        with request(f'https://api.openstreetmap.org/api/0.6/way/{id_}/full.json') as response:
            parsed=json.load(response)
        nodes={e['id']:e for e in parsed['elements'] if e['type']=='node'}
        way=next(e for e in parsed['elements'] if e['type']=='way' and e['id']==id_)
        way['geometry']=[{'lat':nodes[i]['lat'],'lon':nodes[i]['lon']} for i in way['nodes']]
        elements.append(way)
    from datetime import datetime, timezone
    stamp=datetime.now(timezone.utc).isoformat(timespec='seconds')
    output.write_text(json.dumps({'osm3s':{'timestamp_osm_base':stamp},'elements':elements},ensure_ascii=False),encoding='utf-8')
    print('OSM read API',[(x['id'],x['tags'].get('name',''),x.get('timestamp')) for x in elements])


def imagery():
    for label,lon,lat in [('giriş',34.5687111,37.3996639),('kamp',34.560732,37.404352)]:
        parent=None
        for z in (15,17,18,19):
            n=2**z
            x=int((lon/360+.5)*n)
            y=int((.5-math.asinh(math.tan(math.radians(lat)))/(2*math.pi))*n)
            try:
                with request(f'{ENDPOINT}/tile/{z}/{y}/{x}?blankTile=false') as response:
                    raw=response.read()
                    cors=response.headers.get('Access-Control-Allow-Origin')
                    blank=response.headers.get('blank-tile')
                if blank=='true':
                    print(label,'z',z,'empty tile',flush=True)
                    continue
                image=Image.open(io.BytesIO(raw)).convert('RGB')
                delta=None
                if parent:
                    p,px,py,old=parent
                    scale=2**(z-p)
                    step=256/scale
                    a,b=(x-px*scale)*step,(y-py*scale)*step
                    estimate=old.crop((a,b,a+step,b+step)).resize(image.size,Image.Resampling.BICUBIC)
                    delta=round(sum(ImageStat.Stat(ImageChops.difference(image,estimate)).mean)/3,2)
                print(label,'z',z,image.size,'m/px',round(156543.033928*math.cos(math.radians(lat))/n,3),
                      'CORS',cors,'parent MAE',delta,flush=True)
                parent=(z,x,y,image)
            except OSError as error:
                print(label,'z',z,error,flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--osm',type=Path)
    parser.add_argument('--imagery',action='store_true')
    args=parser.parse_args()
    if args.imagery:
        imagery()
    if args.osm:
        osm(args.osm)
