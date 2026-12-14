// Animated precipitation radar on a Leaflet map (NEXRAD/IEM in the US, RainViewer elsewhere).
// Native: rendered in a WebView. Web: rendered in an iframe via srcdoc.
import { Platform, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { createElement } from 'react';

// US (CONUS): NEXRAD composite reflectivity from Iowa Environmental Mesonet, classic NWS dBZ colors,
// 5-min frames for the past hour, zoom up to 10. Elsewhere: RainViewer (free tier = one blue color scheme, zoom 7).
// Both are free and keyless.
const LEGEND = [
  ['#04e9e7', '5'], ['#019ff4', '15'], ['#0300f4', '20'], ['#02fd02', '25'], ['#01c501', '30'], ['#008e00', '35'],
  ['#fdf802', '40'], ['#e5bc00', '45'], ['#fd9500', '50'], ['#fd0000', '55'], ['#d40000', '60'], ['#bc0000', '65'],
  ['#f800fd', '70'], ['#9854c6', '75'],
];

export function radarHtml(lat: number, lon: number): string {
  const us = lat > 23 && lat < 50.5 && lon > -126 && lon < -65;
  const legend = LEGEND.map(([c, v]) => `<div class="sw" style="background:${c}"><span>${v}</span></div>`).join('');
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body,#map{height:100%;margin:0;background:#0b1220}
#bar{position:absolute;left:8px;right:8px;bottom:10px;z-index:999;display:flex;gap:8px;align-items:center;
background:rgba(11,18,32,.85);color:#e5edf7;font:13px -apple-system,system-ui,sans-serif;padding:8px 10px;border-radius:10px}
#bar button{background:#2563eb;color:#fff;border:0;border-radius:6px;padding:6px 10px;font-weight:600}
#bar input{flex:1}
#leg{position:absolute;left:8px;right:8px;bottom:58px;z-index:999;background:rgba(11,18,32,.85);border-radius:10px;padding:6px 8px 4px;
color:#e5edf7;font:10px -apple-system,system-ui,sans-serif}
#leg .row{display:flex;gap:1px}#leg .sw{flex:1;height:9px;position:relative}
#leg .sw span{position:absolute;top:10px;left:0;font-size:9px;color:#9fb0c8}
#leg .lbl{display:flex;justify-content:space-between;margin-top:12px;color:#9fb0c8}</style></head><body><div id="map"></div>
${us ? `<div id="leg"><div class="row">${legend}</div><div class="lbl"><span>light</span><span>dBZ</span><span>heavy / hail</span></div></div>` : ''}
<div id="bar"><button id="play">❚❚</button><input id="slider" type="range" min="0" max="0" value="0"/><span id="ts">loading…</span></div>
<script>
var US=${us};
var map=L.map('map',{zoomControl:false,attributionControl:true}).setView([${lat},${lon}],US?8:7);
L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',{attribution:US?'Esri | NEXRAD via Iowa Env. Mesonet':'Esri | Radar © RainViewer',maxZoom:12,maxNativeZoom:16}).addTo(map);
L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',{maxZoom:12,zIndex:10,pane:'overlayPane'}).addTo(map);
L.circleMarker([${lat},${lon}],{radius:6,color:'#fff',weight:2,fillColor:'#2563eb',fillOpacity:1}).addTo(map);
var frames=[],layers={},idx=0,playing=true,OP=US?0.8:0.75;
function layer(f){if(!layers[f.url]){layers[f.url]=L.tileLayer(f.url,{opacity:0,maxNativeZoom:US?10:7,maxZoom:12,zIndex:5});layers[f.url].addTo(map);}return layers[f.url];}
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

export default function Radar({ lat, lon, height = 420 }: { lat: number; lon: number; height?: number }) {
  const html = radarHtml(lat, lon);
  if (Platform.OS === 'web') {
    return (
      <View style={{ height, borderRadius: 14, overflow: 'hidden' }}>
        {createElement('iframe', { key: `${lat},${lon}`, srcDoc: html, style: { border: 0, width: '100%', height: '100%' }, title: 'radar' })}
      </View>
    );
  }
  return (
    <View style={{ height, borderRadius: 14, overflow: 'hidden' }}>
      <WebView key={`${lat},${lon}`} originWhitelist={['*']} source={{ html }} javaScriptEnabled style={{ flex: 1 }} />
    </View>
  );
}
