// Animated precipitation radar (RainViewer frames on a Leaflet map).
// Native: rendered in a WebView. Web: rendered in an iframe via srcdoc.
import { Platform, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { createElement } from 'react';

export function radarHtml(lat: number, lon: number): string {
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body,#map{height:100%;margin:0;background:#0b1220}
#bar{position:absolute;left:8px;right:8px;bottom:10px;z-index:999;display:flex;gap:8px;align-items:center;
background:rgba(11,18,32,.85);color:#e5edf7;font:13px -apple-system,system-ui,sans-serif;padding:8px 10px;border-radius:10px}
#bar button{background:#2563eb;color:#fff;border:0;border-radius:6px;padding:6px 10px;font-weight:600}
#bar input{flex:1}</style></head><body><div id="map"></div>
<div id="bar"><button id="play">❚❚</button><input id="slider" type="range" min="0" max="0" value="0"/><span id="ts">loading…</span></div>
<script>
var map=L.map('map',{zoomControl:false,attributionControl:true}).setView([${lat},${lon}],7);
L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',{attribution:'Esri | Radar © RainViewer',maxZoom:12,maxNativeZoom:16}).addTo(map);
L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',{maxZoom:12,zIndex:10,pane:'overlayPane'}).addTo(map);
L.circleMarker([${lat},${lon}],{radius:6,color:'#fff',weight:2,fillColor:'#2563eb',fillOpacity:1}).addTo(map);
var frames=[],layers={},idx=0,playing=true,host='';
function layer(f){if(!layers[f.path]){layers[f.path]=L.tileLayer(host+f.path+'/256/{z}/{x}/{y}/2/1_1.png',{opacity:0,maxNativeZoom:7,maxZoom:12,zIndex:5});layers[f.path].addTo(map);}return layers[f.path];}
function show(i){idx=(i+frames.length)%frames.length;frames.forEach(function(f,j){if(layers[f.path])layers[f.path].setOpacity(j===idx?0.75:0)});
var f=frames[idx];layer(f).setOpacity(0.75);layer(frames[(idx+1)%frames.length]);
document.getElementById('slider').value=idx;
var d=new Date(f.time*1000);document.getElementById('ts').textContent=(f.nowcast?'forecast ':'')+d.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});}
fetch('https://api.rainviewer.com/public/weather-maps.json').then(function(r){return r.json()}).then(function(d){
host=d.host;frames=d.radar.past.concat((d.radar.nowcast||[]).map(function(f){f.nowcast=true;return f}));
document.getElementById('slider').max=frames.length-1;show(d.radar.past.length-1);
setInterval(function(){if(playing)show(idx+1)},700);}).catch(function(e){document.getElementById('ts').textContent='radar unavailable'});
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
