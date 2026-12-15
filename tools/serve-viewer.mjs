import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {extname} from 'node:path';

const root=new URL('../',import.meta.url);
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.json':'application/json','.geojson':'application/geo+json','.bin':'application/octet-stream','.i16':'application/octet-stream',
  '.txt':'text/plain; charset=utf-8','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg',
  '.svg':'image/svg+xml','.gif':'image/gif'};
const rootAssets=/^\/(?:index\.html|(?:kopek|kadiini|pinargozu|sukirildigi|yukarikatir)[a-z0-9-]*\.(?:html|css|js|json|bin|webp|svg|png)|pin-[0-9]+-[0-9]+\.bin|(?:bat|bumak-logo|eskiz|mountains)\.(?:gif|png))$/;
const port=Number(process.argv[2]??8765);
createServer(async(request,response)=>{
  try{
    const path=decodeURIComponent(new URL(request.url,'http://localhost').pathname);
    if(!['GET','HEAD'].includes(request.method)||path.includes('\\')||path.split('/').some(part=>part.startsWith('.'))||
      !(/^\/viewer\/(?:kopek|pinargozu|core|ui|data)\//.test(path)||rootAssets.test(path))){response.writeHead(404).end();return;}
    const file=fileURLToPath(new URL(`.${path.endsWith('/')?`${path}index.html`:path}`,root));
    const info=await stat(file);
    if(!info.isFile()){response.writeHead(404).end();return;}
    response.writeHead(200,{'Content-Type':mime[extname(file)]??'application/octet-stream','Content-Length':info.size,'Cache-Control':'no-store'});
    if(request.method==='HEAD')response.end();else createReadStream(file).pipe(response);
  }catch{response.writeHead(404).end();}
}).listen(port,'127.0.0.1',()=>console.log(`http://localhost:${port}/viewer/kopek/`));
