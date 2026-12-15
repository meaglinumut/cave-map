import {SRGBColorSpace, Texture, LinearFilter, LinearMipmapLinearFilter, ClampToEdgeWrapping} from 'three';

export function filterImagery(texture, anisotropy){
  texture.colorSpace=SRGBColorSpace;
  texture.magFilter=LinearFilter;
  texture.minFilter=LinearMipmapLinearFilter;
  texture.generateMipmaps=true;
  texture.anisotropy=anisotropy;
  texture.wrapS=texture.wrapT=ClampToEdgeWrapping;
  texture.needsUpdate=true;
  return texture;
}

const id = ({z,x,y}) => `${z}/${x}/${y}`;
export function imageryCache(config, invalidate, anisotropy=1) {
  let provider = config.providers[config.provider];
  let key = sessionStorage.getItem(`cave-imagery:${config.provider}`);
  if (provider?.requiresKey && !key) {
    provider = config.providers[config.fallbackProvider];
    key = sessionStorage.getItem(`cave-imagery:${config.fallbackProvider}`);
  }
  const enabled = Boolean(provider && (!provider.requiresKey || key));
  const entries = new Map();
  // Keep the small, bounded overview resident. Split only after its
  // texture is available; higher levels can then refine independently.
  const base=config.baseZoom, capacity=base?160:100;
  let frame = 0, active = 0, disposed = false;

  function queue(tile) {
    const name = id(tile);
    let entry = entries.get(name);
    if (!entry) { entry = {tile, last:frame}; entries.set(name,entry); }
    entry.last = frame;
    if (entry.retry && entry.retry < performance.now()) delete entry.retry;
    return entry;
  }
  function start() {
    if (!enabled || disposed) return;
    const pending = [...entries.values()].filter(e => !e.texture && !e.controller && !e.retry && e.last === frame)
      .sort((a,b) => b.priority - a.priority);
    for (const entry of pending.slice(0, Math.max(0, 6 - active))) {
      const controller = new AbortController();
      entry.controller = controller;
      const url = provider.url.replace('{z}',entry.tile.z).replace('{x}',entry.tile.x).replace('{y}',entry.tile.y).replace('{key}',encodeURIComponent(key || ''));
      active++;
      fetch(url, {signal:controller.signal, mode:'cors'}).then(response => {
        if (!response.ok || response.headers.get('blank-tile') === 'true') throw new Error(`Karo yok (${response.status})`);
        return response.blob();
      }).then(blob => createImageBitmap(blob, {imageOrientation:'flipY', colorSpaceConversion:'none'}))
        .then(bitmap => {
          if (disposed || controller.signal.aborted) { bitmap.close(); return; }
          const texture = new Texture(bitmap);
          texture.flipY = false;
          entry.texture = filterImagery(texture,anisotropy);entry.ready=performance.now();
        }).catch(error => {
          if (error.name !== 'AbortError') entry.retry = performance.now() + 30000;
        }).finally(() => { delete entry.controller; active--; if (!disposed) { invalidate(); start(); } });
    }
  }
  function release(entry) { entry.controller?.abort(); entry.texture?.dispose(); entry.texture?.image.close(); }
  return {
    provider, enabled,
    get unavailable(){return enabled&&[...entries.values()].some(entry=>entry.last===frame&&entry.retry);},
    begin() { frame++; },
    request(tile){
      if(!enabled||tile.z>provider.maxZoom)return null;
      const entry=queue(tile);
      entry.priority=tile.z===base?5:3;
      return entry;
    },
    find(tile) {
      if (!enabled) return null;
      const min = Math.max(provider.minZoom, Math.min(tile.z, 10));
      const max = Math.min(provider.maxZoom, tile.z);
      if(max<min)return null;
      let fallback;
      for (let z = max; z >= min; z--) {
        const factor = 2 ** (tile.z - z), x = Math.floor(tile.x / factor), y = Math.floor(tile.y / factor);
        const source={z,x,y}, entry=z===max?queue(source):entries.get(id(source));
        if(entry?.texture){entry.last=frame;return {texture:entry.texture,ready:entry.ready,x:tile.x/factor-x,y:1-(tile.y/factor-y)-1/factor,scale:1/factor,z};}
        if(z===max) entry.priority=entry.retry?0:2;
        if(z<max&&!fallback&&!entry?.retry)fallback=source;
      }
      if(fallback)queue(fallback).priority=3;
      return null;
    },
    end() {
      for (const [name, entry] of entries) if (entry.last < frame - (base?16:3) && entry.controller && entry.tile.z!==base) { entries.delete(name); release(entry); }
      const idle = [...entries].filter(([,e]) => e.last < frame - 1 && e.tile.z!==base).sort((a,b) => a[1].last - b[1].last);
      for (const [name, entry] of idle.slice(0, Math.max(0, entries.size - capacity))) { entries.delete(name); release(entry); }
      start();
    },
    dispose() { disposed = true; for (const entry of entries.values()) release(entry); entries.clear(); }
  };
}
