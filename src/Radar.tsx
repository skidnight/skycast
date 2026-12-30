// Animated precipitation radar on a Leaflet map (NEXRAD/IEM in the US, RainViewer elsewhere).
// Native: rendered in a WebView. Web: rendered in an iframe via srcdoc.
import { Linking, Platform, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { createElement } from 'react';
import { USER_AGENT } from './userAgent';

// US (CONUS): NEXRAD composite reflectivity from Iowa Environmental Mesonet, 5-min frames for the past hour,
// zoom up to 10. Elsewhere: RainViewer (free tier = one blue color scheme, zoom 7). Both are free and keyless.
//
// IEM's n0q tiles include everything the radars see: clear-air returns, ground clutter, birds/bugs and noise
// (the grey/blue speckle). We decode each tile pixel back to dBZ using IEM's n0q palette, drop returns below
// MIN_DBZ, despeckle weak isolated pixels, and repaint with the classic NWS colors so the legend is exact.
const MIN_DBZ = 10; // below this is almost never precipitation reaching the ground
const KEEP_DBZ = 30; // at or above this, never despeckle (small strong cells are real)
// Classic NWS reflectivity scale: [color, lower bound dBZ]
const LEGEND: [string, number][] = [
  ['#019ff4', 10], ['#0300f4', 15], ['#02fd02', 20], ['#01c501', 25], ['#008e00', 30], ['#fdf802', 35],
  ['#e5bc00', 40], ['#fd9500', 45], ['#fd0000', 50], ['#d40000', 55], ['#bc0000', 60], ['#f800fd', 65],
  ['#9854c6', 70], ['#fdfdfd', 75],
].filter(([, v]) => (v as number) >= MIN_DBZ) as [string, number][];
// IEM n0q palette: 256 RGB hex triplets, index i = (dBZ + 32) * 2 (from the USCOMP n0q_0.png color table)
const N0Q_PALETTE =
  '00000085718f85728f86738d87758b87768b887789897987897a878a7b858b7d848b7e848c7f828d81808d82808e837e8f847c8f857c90877b918879918979928b77938d759691539894579b975b9d9a60a09d64a3a068a5a36da8a671aaa976adac7ab0af7eb2b283b7b88cbabb90bdbe94bfc199c2c49dc4c7a2c7caa6cacdaaccd0afd2d4b4cfd2b4c9ccb4c6c9b4c3c7b4c0c4b4bdc1b4b9beb4b6bbb4b3b9b4b0b6b4adb3b4aab0b4a4abb4a0a8b49da5b49aa2b497a0b4949db4919ab4949bb59098b48c95b38892b2808cb07c89af7886ae7483ac7080ab6c7daa6779a96376a85f73a75b70a6576da44f67a24b64a14761a0435e9f415b9e4361a24568a6486faa4a76ae4d7db24f84b6518bbb5699c3599fc75ba6cb5eadcf60b4d462bbd865c2dc67c9e06ad0e46fd6e868d6d759d6b352d6a24bd69043d67e3cd66d35d65b11d51811d11710cd1710c81610c4160fbc150fb7140eb3140eaf130eab130da6120da2120d9e110c99110c95100c91100b880f0b840e0a800e0a7c0d0a770d09730c096f0c096b0b08660b08620a095e09327308467d085b88076f9207849d0698a806adb205c1bd05d6c704ead204ffe200ffd800ffd300ffce00ffc900ffc400ffc000ffbb00ffb600ffb100ffac00ffa700ffa200ff9900ff9400ff8f00ff8a00ff8500ff8000ff0000f80000f10000ea0000e30000d50000cd0000c60000bf0000b80000b10000aa0000a300009b00009400008d00007f0000780000710000fffffffff5ffffeaffffdfffffd4ffffc9ffffbeffffb3ffff9dffff92ffff75fffc6bfdf960faf656f7f34bf4f040f1ed36efea2bece720e9e10be3b200ffac00fca400f79b00f49300ef8800ea8300e87900e27200dd6900db05ecf005ebf005eaf005dde005dce005dbe005cdd005ccd004bdc004bcc004bbc004aeb004adb0049ea0049da0049ca0038e90038d90038c90037e80037d80036f70036e70036d70025f60025e60024f50024e50024d50023f40023e40023d40013030012f30012020011f20011e203a67b53a66b53a65b53a64b53a63b53a62b5';

// On-map credits. Esri requires "Powered by Esri" plus the basemap's data providers (the service's
// copyrightText) on the map; RainViewer asks for "Weather data by RainViewer" linked to rainviewer.com.
const ESRI_CREDIT =
  'Powered by <a href="https://www.esri.com">Esri</a> | Sources: Esri, HERE, Garmin, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, and the GIS user community';
const IEM_CREDIT = 'Radar: NOAA NEXRAD via <a href="https://mesonet.agron.iastate.edu/">Iowa Environmental Mesonet</a>';
const RAINVIEWER_CREDIT = '<a href="https://www.rainviewer.com/">Weather data by RainViewer</a>';

export function radarHtml(lat: number, lon: number): string {
  const us = lat > 23 && lat < 50.5 && lon > -126 && lon < -65;
  const legend = LEGEND.map(([c, v]) => `<div class="sw" style="background:${c}"><span>${v}</span></div>`).join('');
  const bins = JSON.stringify(LEGEND.map(([c, v]) => [v, parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]));
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body,#map{height:100%;margin:0;background:#0b1220}
#bar{position:absolute;left:8px;right:8px;top:8px;z-index:999;display:flex;gap:8px;align-items:center;
background:rgba(11,18,32,.85);color:#e5edf7;font:13px -apple-system,system-ui,sans-serif;padding:8px 10px;border-radius:10px}
#bar button{background:#2563eb;color:#fff;border:0;border-radius:6px;padding:6px 10px;font-weight:600}
#bar input{flex:1}
#leg{position:absolute;left:8px;right:8px;bottom:22px;z-index:999;background:rgba(11,18,32,.85);border-radius:10px;padding:6px 8px 4px;
color:#e5edf7;font:10px -apple-system,system-ui,sans-serif}
#leg .row{display:flex;gap:1px}#leg .sw{flex:1;height:9px;position:relative}
#leg .sw span{position:absolute;top:10px;left:0;font-size:9px;color:#9fb0c8}
#leg .lbl{display:flex;justify-content:space-between;margin-top:12px;color:#9fb0c8}
/* Data attribution (Esri, RainViewer/IEM): always visible at the bottom of the map, never under the legend */
.leaflet-control-attribution{font:11px -apple-system,system-ui,sans-serif;color:#323232;background:rgba(255,255,255,.65)!important;white-space:normal;max-width:calc(100vw - 16px)}
.leaflet-control-attribution a{color:#0b4ea2}</style></head><body><div id="map"></div>
${us ? `<div id="leg"><div class="row">${legend}</div><div class="lbl"><span>light</span><span>dBZ</span><span>heavy / hail</span></div></div>` : ''}
<div id="bar"><button id="play">❚❚</button><input id="slider" type="range" min="0" max="0" value="0"/><span id="ts">loading…</span></div>
<script>
var US=${us};
var map=L.map('map',{zoomControl:false,attributionControl:true}).setView([${lat},${lon}],US?8:7);
L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',{attribution:${JSON.stringify(ESRI_CREDIT)},maxZoom:12,maxNativeZoom:16}).addTo(map);
map.attributionControl.addAttribution(US?${JSON.stringify(IEM_CREDIT)}:${JSON.stringify(RAINVIEWER_CREDIT)});
// keep the legend above the (possibly wrapped) attribution; open credit links outside the map
function placeLegend(){var l=document.getElementById('leg');if(l)l.style.bottom=(map.attributionControl.getContainer().offsetHeight+6)+'px';}
placeLegend();window.addEventListener('resize',placeLegend);
map.attributionControl.getContainer().addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a');if(!a)return;e.preventDefault();
  if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(JSON.stringify({open:a.href}));else window.open(a.href,'_blank','noopener');});
L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',{maxZoom:12,zIndex:10,pane:'overlayPane'}).addTo(map);
L.circleMarker([${lat},${lon}],{radius:6,color:'#fff',weight:2,fillColor:'#2563eb',fillOpacity:1}).addTo(map);
var frames=[],layers={},idx=0,playing=true,OP=US?0.8:0.75;
// --- NEXRAD cleanup: n0q pixel -> dBZ, threshold + despeckle, repaint in NWS colors ---
var PAL='${N0Q_PALETTE}',MIN_DBZ=${MIN_DBZ},KEEP_DBZ=${KEEP_DBZ},BINS=${bins},DBZ=new Map();
for(var pi=1;pi<256;pi++){var pk=parseInt(PAL.substr(pi*6,6),16);if(pk&&!DBZ.has(pk))DBZ.set(pk,pi/2-32);}
function cleanTile(cv,img,z){
  var W=cv.width,H=cv.height,ctx=cv.getContext('2d');ctx.drawImage(img,0,0,W,H);
  var im=ctx.getImageData(0,0,W,H),px=im.data,n=W*H,d=new Float32Array(n),p,x,y;
  for(p=0;p<n;p++){var o=p*4,v=px[o+3]<128?undefined:DBZ.get((px[o]<<16)|(px[o+1]<<8)|px[o+2]);d[p]=v===undefined?-99:v;}
  // one n0q cell is ~1 tile pixel at z8, 2px at z9, 4px at z10: look at neighbouring cells, not sub-pixels
  var s=Math.max(1,Math.round(Math.pow(2,z-8)));
  for(y=0;y<H;y++)for(x=0;x<W;x++){p=y*W+x;var o2=p*4,v2=d[p];
    if(v2>=MIN_DBZ&&v2<KEEP_DBZ){var hit=0,tot=0;
      for(var dy=-s;dy<=s;dy+=s)for(var dx=-s;dx<=s;dx+=s){if(!dx&&!dy)continue;var xx=x+dx,yy=y+dy;
        if(xx<0||yy<0||xx>=W||yy>=H)continue;tot++;if(d[yy*W+xx]>=MIN_DBZ)hit++;}
      if(hit*2<tot)v2=-99;}
    if(v2<MIN_DBZ){px[o2+3]=0;continue;}
    var b=BINS[0];for(var k=1;k<BINS.length&&v2>=BINS[k][0];k++)b=BINS[k];
    px[o2]=b[1];px[o2+1]=b[2];px[o2+2]=b[3];px[o2+3]=255;}
  ctx.putImageData(im,0,0);
}
var NexradLayer=L.TileLayer.extend({createTile:function(c,done){
  var cv=document.createElement('canvas');cv.width=cv.height=256;var img=new Image();img.crossOrigin='anonymous';
  img.onload=function(){try{cleanTile(cv,img,c.z)}catch(e){cv.getContext('2d').drawImage(img,0,0)}done(null,cv)};
  img.onerror=function(){done(new Error('tile'),cv)};img.src=this.getTileUrl(c);return cv;}});
function nexradLayer(u,o){return new NexradLayer(u,o)}
function layer(f){if(!layers[f.url]){layers[f.url]=(US?nexradLayer:L.tileLayer)(f.url,{opacity:0,maxNativeZoom:US?10:7,maxZoom:12,zIndex:5});layers[f.url].addTo(map);}return layers[f.url];}
function show(i){idx=(i+frames.length)%frames.length;frames.forEach(function(f,j){if(layers[f.url])layers[f.url].setOpacity(j===idx?OP:0)});
var f=frames[idx];layer(f).setOpacity(OP);layer(frames[(idx+1)%frames.length]);
document.getElementById('slider').value=idx;
var d=new Date(f.time*1000);document.getElementById('ts').textContent=(f.nowcast?'forecast ':'')+d.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});}
function start(last){document.getElementById('slider').max=frames.length-1;show(last);setInterval(function(){if(playing)show(idx+1)},700);}
function fail(){document.getElementById('ts').textContent='radar unavailable'}
if(US){
  // Build frames right away from an estimated latest scan time; correct the timestamps when IEM reports the real one.
  var t0=Math.floor(Date.now()/300000)*300-300;
  for(var m=55;m>=0;m-=5){var lay='nexrad-n0q-900913'+(m?'-m'+(m<10?'0':'')+m+'m':'');
    frames.push({ago:m,time:t0-m*60,url:'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/'+lay+'/{z}/{x}/{y}.png'});}
  start(frames.length-1);
  fetch('https://mesonet.agron.iastate.edu/data/gis/images/4326/USCOMP/n0q_0.json').then(function(r){return r.json()}).then(function(d){
    var t=Date.parse(d.meta.valid)/1000;if(t)frames.forEach(function(f){f.time=t-f.ago*60});}).catch(function(){});
}else{
  fetch('https://api.rainviewer.com/public/weather-maps.json').then(function(r){return r.json()}).then(function(d){
    frames=d.radar.past.map(function(f){return {time:f.time,url:d.host+f.path+'/256/{z}/{x}/{y}/2/1_1.png'}})
      .concat((d.radar.nowcast||[]).map(function(f){return {time:f.time,nowcast:true,url:d.host+f.path+'/256/{z}/{x}/{y}/2/1_1.png'}}));
    start(d.radar.past.length-1);}).catch(fail);
}
document.getElementById('play').onclick=function(){playing=!playing;this.textContent=playing?'❚❚':'▶'};
document.getElementById('slider').oninput=function(){playing=false;document.getElementById('play').textContent='▶';show(+this.value)};
</script></body></html>`;
}

// Credit links tapped inside the map open in the browser instead of navigating the WebView.
function openCreditLink(e: { nativeEvent: { data: string } }) {
  try {
    const url = JSON.parse(e.nativeEvent.data)?.open;
    if (typeof url === 'string' && url.startsWith('https://')) Linking.openURL(url).catch(() => {});
  } catch {}
}

export default function Radar({ lat, lon, height = 420 }: { lat: number; lon: number; height?: number }) {
  const html = radarHtml(lat, lon);
  if (Platform.OS === 'web') {
    return (
      <View style={{ height, borderRadius: 14, overflow: 'hidden' }}>
        {createElement('iframe', { key: `${lat},${lon}`, srcDoc: html, style: { border: 0, width: '100%', height: '100%' }, title: 'radar' })}
      </View>
    );
  }
  // The map's own requests (IEM radar tiles + frame metadata, RainViewer, Esri) carry SkyCast's identifying
  // User-Agent too: appended to the WebView's default UA, which can't be set per fetch from inside the page.
  return (
    <View style={{ height, borderRadius: 14, overflow: 'hidden' }}>
      <WebView
        key={`${lat},${lon}`}
        originWhitelist={['*']}
        source={{ html }}
        javaScriptEnabled
        applicationNameForUserAgent={USER_AGENT}
        style={{ flex: 1 }}
        onMessage={openCreditLink}
      />
    </View>
  );
}
