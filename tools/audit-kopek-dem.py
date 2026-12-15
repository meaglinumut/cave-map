"""Compare ALOS, the previous outer grid, and the survey without moving any geometry."""
import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from osgeo import gdal, osr

ROOT=Path(__file__).resolve().parents[1]
DATA=ROOT/'viewer/data/kopek'


def sample(grid,x,y,nodata):
    nrows,ncols=grid.shape
    i=np.asarray(x).astype(int).clip(0,ncols-2)
    j=np.asarray(y).astype(int).clip(0,nrows-2)
    a,b=x-i,y-j
    corners=np.asarray([grid[j,i],grid[j,i+1],grid[j+1,i],grid[j+1,i+1]],dtype=float)
    valid=(x>=0)&(x<=ncols-1)&(y>=0)&(y<=nrows-1)&np.all(corners!=nodata,axis=0)
    weights=np.asarray([(1-a)*(1-b),a*(1-b),(1-a)*b,a*b])
    return np.where(valid,(corners*weights).sum(axis=0),np.nan)


def summary(values):
    a=np.asarray(values); a=a[np.isfinite(a)]
    return {'n':a.size,'min':round(float(a.min()),2),'max':round(float(a.max()),2),
            'median':round(float(np.median(a)),2),'rmse':round(float(np.sqrt(np.mean(a*a))),2),
            'p95abs':round(float(np.percentile(np.abs(a),95)),2)} if a.size else {'n':0}


def run(source,previous):
    gdal.UseExceptions()
    dem=gdal.Open(str(source)); band=dem.GetRasterBand(1); raw=band.ReadAsArray();srs=dem.GetSpatialRef()
    manifest=json.loads((DATA/'manifest.json').read_text(encoding='utf-8')); tc=manifest['terrain'];frame=manifest['frame']
    info=json.loads((DATA/'terrain/outer.json').read_text(encoding='utf-8'))
    new=np.fromfile(DATA/'terrain/outer.i16',dtype='<i2').reshape(info['rows'],info['cols'])
    if previous.suffix.lower() in {'.tif','.tiff'}:
        import importlib
        prepare=importlib.import_module('prepare-kopek')
        with TemporaryDirectory() as temporary:
            prepare.OUT=Path(temporary)
            prepare.terrain(previous,'copernicus')
            old=np.fromfile(prepare.OUT/'terrain/outer.i16',dtype='<i2').reshape(new.shape)
    else:
        old=np.fromfile(previous,dtype='<i2').reshape(new.shape)
    common=(new!=info['nodata'])&(old!=info['nodata']);delta=np.where(common,new.astype(float)-old,np.nan)
    survey=json.loads((ROOT/'kopek.json').read_text(encoding='utf-8')); g=tc['localGrid']
    local=np.array(survey['z']).reshape(g['rows'],g['cols'])
    mesh_count=manifest['survey']['meshVertices']
    mesh=np.fromfile(ROOT/'kopek-v3.bin',dtype='<f4',count=mesh_count*3).reshape(-1,3)
    def local_at(x,y):return sample(local,(x-g['west'])*g['cols']/g['width']-.5,(g['north']-y)*g['rows']/g['height']-.5,np.nan)
    def outer_at(grid,x,y):return sample(grid,(x-info['west'])/info['step'],(info['north']-y)/info['step'],info['nodata'])
    def blended(grid,x,y):
        near=local_at(x,y);far=outer_at(grid,x,y)
        edge=np.minimum.reduce([x-g['west'],g['west']+g['width']-x,g['north']-y,y-g['north']+g['height']])
        f=np.clip((edge-max(g['width']/g['cols'],g['height']/g['rows']))/tc['feather'],0,1);f=f*f*(3-2*f)
        return np.where(np.isfinite(near)&np.isfinite(far),far+(near-far)*f,np.where(np.isfinite(near),near,far))
    x,y=np.meshgrid(g['west']+(np.arange(g['cols'])+.5)*g['width']/g['cols'],g['north']-(np.arange(g['rows'])+.5)*g['height']/g['rows'])
    diff_old=local-outer_at(old,x,y);diff_new=local-outer_at(new,x,y)
    edge=np.minimum.reduce([x-g['west'],g['west']+g['width']-x,g['north']-y,y-g['north']+g['height']]); at_join=edge<=tc['feather']
    x0=(x.min()+x.max())/2;y0=(y.min()+y.max())/2
    quadrants={}
    for name,mask in {'NW':(x<x0)&(y>=y0),'NE':(x>=x0)&(y>=y0),'SW':(x<x0)&(y<y0),'SE':(x>=x0)&(y<y0)}.items():
        quadrants[name]={'old':summary(diff_old[mask]),'new':summary(diff_new[mask])}
    stations=np.array(survey['2']); sz=stations[:,2];xs,ys=stations[:,:2].T
    mz=mesh[:,2];mx,my=mesh[:,:2].T
    old_m=blended(old,mx,my);new_m=blended(new,mx,my);raw_gaps=mz-new_m;away=np.hypot(mx,my)>12
    previous_stations=blended(old,xs,ys);new_stations=blended(new,xs,ys)
    projection=osr.SpatialReference();projection.ImportFromProj4(f"+proj=aeqd +lat_0={frame['latitude']} +lon_0={frame['longitude']} +R={frame['radius']} +units=m +no_defs")
    wgs=osr.SpatialReference();wgs.ImportFromEPSG(4326); wgs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    to_geo=osr.CoordinateTransformation(projection,wgs)
    west,south,east,north=tc['extent']; d=info['step']; pts=[to_geo.TransformPoint(a,b) for a,b in [(west-d,south-d),(west-d,north+d),(east+d,south-d),(east+d,north+d)]]
    bbox=[min(p[0] for p in pts),max(p[0] for p in pts),min(p[1] for p in pts),max(p[1] for p in pts)]
    highest=np.nanargmax(raw_gaps)
    print(json.dumps({'crs':srs.GetAuthorityCode(None),'vertical_embedded':bool(srs.IsCompound()),'nodata_tag':band.GetNoDataValue(),
      'sentinel_cells':int(np.count_nonzero(raw==-9999)),'optimized_nodata_cells':int(np.count_nonzero(new==info['nodata'])),
      'bbox_required_padded_by_one_cell_W_E_S_N':bbox,'outer_new_minus_old':summary(delta),'local_overlap_quadrants':quadrants,
      'seam_old':summary(diff_old[at_join]),'seam_new':summary(diff_new[at_join]),
      'stations_original_recorded_minus_new':summary(np.array([s[1] for s in survey['stations']])-new_stations),
      'station_new_minus_old':summary(new_stations-previous_stations),'mesh_dem_new_minus_old':summary(new_m-old_m),
      'station_above_dem_ids':[(survey['stations'][i][0],round(float(sz[i]-z),2)) for i,z in enumerate(new_stations) if sz[i]-z>.01],
      'mesh_above_old':int(np.sum(mz-old_m>.01)),'mesh_above_new':int(np.sum(raw_gaps>.01)),
      'mesh_above_new_outside_entrance':int(np.sum((raw_gaps>.01)&away)),
      'highest_protrusion':{'meters':round(float(raw_gaps[highest]),3),'lon_lat':to_geo.TransformPoint(float(mx[highest]),float(my[highest]))[:2],
      'from_entrance_m':round(float(np.hypot(mx[highest],my[highest])),2)},
      'entry_old_new':[round(float(previous_stations[0]),2),round(float(new_stations[0]),2)]},indent=2,ensure_ascii=False))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('alos',type=Path);parser.add_argument('previous_grid',type=Path)
    args=parser.parse_args();run(args.alos,args.previous_grid)
