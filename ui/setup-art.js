'use strict';

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{dark?:boolean,goal?:'solo'|'team'|'join'|'ai'}} options
 */
window.drawAtlasIntro = function drawAtlasIntro(canvas, {dark=false,goal='solo'}={}) {
  const {width:w, height:h} = canvas;
  if (!w || !h) return;
  const c = canvas.getContext('2d');
  if (!c) return;
  const {sin,cos,PI}=Math;
  const tilt = goal==='team'?1:goal==='join'?-1:goal==='ai'?1.5:0;
  c.save();
  c.setTransform(w/1000,0,0,h*.54/720,0,h*.46);
  const base=c.createLinearGradient(0,-640,290,790);
  (dark?['#091024','#0b183c','#102e67','#070e24']:['#2343dc','#233cdf','#2439d6','#1828b5']).forEach((col,i)=>base.addColorStop(i/3,col));
  c.fillStyle=base;
  c.fillRect(-1,-650,1010,1400);
  const haze=c.createRadialGradient(665,234,0,665,234,512);
  haze.addColorStop(0,dark?'#1e70d54f':'#708bff62');
  haze.addColorStop(1,'#476ffe00');
  c.fillStyle=haze;
  c.fillRect(0,-280,1000,1020);
  const strand=c.createLinearGradient(-60,0,1060,0);
  const colors=dark?
    ['#22408b','#579fff','#c8faff','#5279ea','#1442a5','#45c8ff','#e1ffff','#5893fb','#3580f2']:
    ['#648dff','#b3dcff','#ffffff','#a0bbff','#597fff','#a6ecff','#ffffff','#adc8ff','#6693ff'];
  colors.forEach((color,i)=>strand.addColorStop([0,.17,.285,.37,.467,.58,.672,.815,1][i],color));
  const curve=(t,z)=>{
    const wave=sin(t*PI),crease=cos(t*2*PI);
    const spine=530-81*t+tilt*24*wave;
    const seam=348+234*t+14*wave;
    const l=257-121*t+68*wave+tilt*24;
    const r=665+98*t+96*wave-tilt*18;
    const low=127+354*t+118*wave+tilt*33*(1-t);
    const high=57+417*t+92*wave-tilt*13*(1-t);
    c.beginPath();
    c.moveTo(-44,235+262*t-103*wave+z*48);
    c.bezierCurveTo(77-41*t,286+147*t+z*55, l-64-8*t,low+39*crease+z*80, l,low+z*97);
    c.bezierCurveTo(l+78+38*t,low-32*crease+z*97,spine-86+58*wave,seam-91+68*wave+z*40,spine,seam+z*58);
    c.bezierCurveTo(spine+136*t+65-70*wave,seam-156+9*wave+z*35,r-101,high+84*(1-t)+z*94,r,high+z*94);
    c.bezierCurveTo(r+115-44*t,high-92+92*t+z*98,880+58*t,301+116*t-95*wave+z*61,1076,210+263*t-122*wave+z*32);
  };
  c.strokeStyle=strand;
  for(let i=14;i>0;i--){
    curve(1,i/14);
    c.lineWidth=i===14?2:1.35;
    c.globalAlpha=.78-i/41;
    c.stroke();
  }
  for(let i=0;i<=104;i++){
    const t=i/104;
    curve(t,0);
    c.globalAlpha=.86-.32*sin(t*PI);
    c.lineWidth=i%13===0?2.45:1.46;
    c.stroke();
  }
  const film=document.createElement('canvas');
  film.width=239;
  film.height=233;
  const ink=film.getContext('2d');
  if (ink) {
    const grain=ink.createImageData(film.width,film.height),a=grain.data;
    let seed=127;
    for(let i=0;i<a.length;i+=4){
      seed=Math.imul(seed,1664525)+1013904223|0;
      a[i]=a[i+1]=a[i+2]=seed>>>24;
      a[i+3]=255;
    }
    ink.putImageData(grain,0,0);
    c.resetTransform();
    c.globalAlpha=dark ? .048 : .065;
    c.fillStyle=c.createPattern(film,'repeat');
    c.fillRect(0,0,w,h);
  }
  c.restore();
};
