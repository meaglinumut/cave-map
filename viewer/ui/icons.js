const paths={back:'M11 5l-7 7 7 7M4 12h16',layers:'M12 2l10 6-10 6L2 8zM2 12l10 6 10-6M2 16l10 6 10-6',info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM12 11v6M12 7h.01',plus:'M12 5v14M5 12h14',minus:'M5 12h14',reset:'M4 11a8 8 0 1 1 2 7M4 4v7h7',full:'M9 4H4v5M15 4h5v5M4 15v5h5M20 15v5h-5',close:'M6 6l12 12M18 6L6 18',cube:'M12 2l10 5v10l-10 5-10-5V7zM2 7l10 5 10-5M12 12v10',map:'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15',profile:'M2 17l6-10 4 5 4-8 6 13M2 21h20',section:'M2 8l5-4 6 4 4-3 5 3v12H2zM2 12h20M9 13v7M15 13v7'};
export function renderIcons(){
  for(const element of document.querySelectorAll('[data-icon]'))element.prepend(icon(paths[element.dataset.icon]));
}

const markerPaths={
  cave:'M4.5 19v-6a7.5 7.5 0 0 1 15 0v6h-4v-6a3.5 3.5 0 0 0-7 0v6z',
  tent:'M12 2 1 20h22zM12 8l5 9H7z',
  summit:'M1 20 10 4l4 7 3-5 6 14zM7 12l3-5 3 5-3-1z',
  lake:'M2 7c2.5-2.4 4.3-2.4 6.7 0s4.2 2.4 6.6 0c2.4-2.4 4.2-2.4 6.7 0v2.8c-2.5-2.4-4.3-2.4-6.7 0s-4.2 2.4-6.6 0C6.3 7.4 4.5 7.4 2 9.8zm0 7c2.5-2.4 4.3-2.4 6.7 0s4.2 2.4 6.6 0c2.4-2.4 4.2-2.4 6.7 0v2.8c-2.5-2.4-4.3-2.4-6.7 0s-4.2 2.4-6.6 0c-2.4-2.4-4.2-2.4-6.7 0z',
  water:'M12 2C8 8 5 11 5 15a7 7 0 0 0 14 0c0-4-3-7-7-13zm-4 13h2a2 2 0 0 0 2 2v2a4 4 0 0 1-4-4z',
  entrance:'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z',
  place:'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14z'
};

function icon(d){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const path=document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',d);svg.append(path);
  return svg;
}

// Screen-space symbols stay above the depth buffer. Label collisions never hide the symbol.
export function mapAnnotation(viewport,point,name,kind,priority,title){
  const marker=icon(markerPaths[kind]);
  marker.classList.add('world-marker',`marker-${kind}`);
  marker.firstElementChild.setAttribute('fill-rule','evenodd');
  const element=document.createElement('div');element.className='world-label';element.textContent=name;
  if(title)element.title=title;
  viewport.append(marker,element);
  return {marker,element,point,priority};
}
