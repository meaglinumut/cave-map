"""Convert a published-rights-cleared, orthorectified RGB GeoTIFF to a viewer overlay."""
import argparse
import json
from pathlib import Path

from osgeo import gdal
from osgeo_utils import gdal2tiles


def prepare(source, target, attribution, tiles=False):
    gdal.UseExceptions()
    original=gdal.Open(str(source))
    if original.RasterCount not in (3,4) or not original.GetSpatialRef():
        raise ValueError('Input must be an orthorectified RGB or RGBA GeoTIFF with embedded CRS')
    if any(original.GetRasterBand(i).DataType != gdal.GDT_Byte for i in range(1,4)):
        raise ValueError('Prepare true-color, tone-mapped 8-bit RGB before export')
    raster=gdal.Warp('',original,format='VRT',dstSRS='EPSG:3857',dstAlpha=True,resampleAlg='bilinear')
    transform=raster.GetGeoTransform()
    west,north=transform[0],transform[3]
    east=west+raster.RasterXSize*transform[1]
    south=north+raster.RasterYSize*transform[5]
    bounds=[west,south,east,north]
    if tiles:
        if target.exists() and any(target.iterdir()):
            raise ValueError('Use a fresh output directory so obsolete tiles are not published')
        result=gdal2tiles.main(['gdal2tiles','--xyz','--webviewer=none','--tiledriver=WEBP','--webp-quality=91','-x',str(source),str(target)])
        levels=sorted(int(folder.name) for folder in target.iterdir() if folder.is_dir() and folder.name.isdigit())
        if result or not levels:
            raise RuntimeError('No XYZ image tiles were produced')
        print(json.dumps({'tiles':f'{target.name}/{{z}}/{{x}}/{{y}}.webp','bounds3857':bounds,
                          'minZoom':levels[0],'maxZoom':levels[-1],'attribution':attribution},ensure_ascii=False))
        return
    if max(raster.RasterXSize,raster.RasterYSize)>4096:
        raise ValueError('Use --tiles to preserve detail in imagery over 4096 pixels per side')
    target.parent.mkdir(parents=True,exist_ok=True)
    gdal.Translate(str(target),raster,format='WEBP',creationOptions=['QUALITY=91'])
    print(json.dumps({'url':str(Path('imagery-local')/target.name).replace('\\','/'),
                      'bounds3857':bounds,'attribution':attribution},ensure_ascii=False))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('geotiff',type=Path)
    parser.add_argument('webp',type=Path)
    parser.add_argument('--attribution',required=True)
    parser.add_argument('--tiles',action='store_true',help='Write WebP XYZ tiles into an empty directory instead of a single WebP')
    args=parser.parse_args()
    prepare(args.geotiff,args.webp,args.attribution,args.tiles)
