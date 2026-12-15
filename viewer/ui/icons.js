const paths={back:'M11 5l-7 7 7 7M4 12h16',layers:'M12 2l10 6-10 6L2 8zM2 12l10 6 10-6M2 16l10 6 10-6',info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM12 11v6M12 7h.01',plus:'M12 5v14M5 12h14',minus:'M5 12h14',reset:'M4 11a8 8 0 1 1 2 7M4 4v7h7',full:'M9 4H4v5M15 4h5v5M4 15v5h5M20 15v5h-5',close:'M6 6l12 12M18 6L6 18',cube:'M12 2l10 5v10l-10 5-10-5V7zM2 7l10 5 10-5M12 12v10',map:'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15',profile:'M2 17l6-10 4 5 4-8 6 13M2 21h20',section:'M2 8l5-4 6 4 4-3 5 3v12H2zM2 12h20M9 13v7M15 13v7'};
export function renderIcons(){
  for(const element of document.querySelectorAll('[data-icon]')){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    const path=document.createElementNS(svg.namespaceURI,'path');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    path.setAttribute('d',paths[element.dataset.icon]);svg.append(path);element.prepend(svg);
  }
}
