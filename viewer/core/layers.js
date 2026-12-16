export function layerControls(get, update, config) {
  const state = {cave:true,terrain:true, satellite:true, relief:false, xray:true, opacity:1};
  function changed() { update(state); }
  for (const name of ['terrain','xray','cave']) {
    if(!get(name))continue;
    get(name).addEventListener('change', event => { state[name] = event.target.checked; changed(); });
  }
  const toggleRows=[
    ['model',config.survey.modelLabel??'V3 hacim modeli','#af652e',true,config.survey.mesh],
    ['centerline','Mağara: ölçüm hatları','#143f5b',true,true],
    ['mainline','Ana ölçüm hattı','#e17828',false,!config.survey.branches,'dash'],
    ['stations','İstasyonlar','#143f5b',false,true,'dot'],
    ['entrance','Giriş noktası','#bf371e',true,config.survey.entranceId!==undefined,'dot'],
    ['bottom','En düşük istasyon','#137768',false,config.survey.bottomId!==undefined,'dot'],
    ['bottomGap','En düşük istasyon DEM farkı','#137768',false,config.survey.bottomId!==undefined,'dash'],
    ['places','Önemli noktalar','#713226',false,config.survey.branches&&!config.hideEmptyPlaces,'dot'],
    ['walls','Duvar atışları','#886354',false,config.survey.branches,'dash'],
    ['ends','Duvar noktaları','#72422b',false,config.survey.branches,'dot'],
    ['contours','Eşyükselti eğrileri · 50 m','#756853',false,true,'dash'],
    ['route','Kamp yolu ve kamp','#ec4397',true,config.route],
    ['lakes','Göl sınırları','#478da1',true,config.context],
    ['context','Diğer çevre bilgileri','#697d65',true,config.context],
    ['caves',config.caveLayerLabel??'Bolkar 2026 mağara noktaları',config.caveLayerLabel?'#111':'#59466e',true,config.caves,'dot'],
    ['camp','2025 Kamp','#248a47',true,config.camp,'dot']
  ];
  for(const [key,label,color,on,allowed,style] of toggleRows){
    state[key]=Boolean(on&&allowed);
    if(!allowed)continue;
    if(key==='contours')get('layer-options').append(document.createElement('hr'));
    const button=document.createElement('button');button.type='button';button.id=`layer-${key}`;
    const swatch=document.createElement('i');swatch.style.setProperty('--swatch',color);swatch.className=style??'';swatch.setAttribute('aria-hidden','true');
    button.append(swatch,document.createTextNode(label));button.setAttribute('aria-pressed',String(state[key]));
    button.onclick=()=>{state[key]=!state[key];button.setAttribute('aria-pressed',String(state[key]));changed();};
    get('layer-options').append(button);
  }
  for (const name of ['satellite','relief']) {
    const button = get(name);
    button.addEventListener('click', () => {
      if(config.surfaceSelector){
        state.satellite=name==='satellite';state.relief=!state.satellite;
        for(const key of ['satellite','relief'])get(key).setAttribute('aria-pressed',String(state[key]));
      }else state[name] = !state[name];
      button.setAttribute('aria-pressed', String(state[name]));
      changed();
    });
  }
  get('opacity').addEventListener('input', ({target}) => {
    state.opacity = Number(target.value) / 100;
    get('opacity-value').textContent = `${target.value}%`;
    changed();
  });
  const panel = get('layers'), toggle = get('layers-button');
  function panelOpen(open) { panel.hidden = !open; document.body.classList.toggle('layers-open',open); toggle.setAttribute('aria-expanded', String(open)); }
  toggle.addEventListener('click', () => panelOpen(panel.hidden));
  return {state, panelOpen};
}
