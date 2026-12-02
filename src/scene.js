import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import * as Solar from './solar.js';
import * as Plan from './plan-data.js';
import { makeFacade, makeFacadeDetails, makeShopFacade, ROOF_COLOR } from './facade.js';

const { BUILDINGS, GROUND_HEIGHT, DEFAULT_YEAR, getBottom, getHeight, getFloorY, getSun, samplePoint } = Solar;
const COLORS=Plan.UNIT_COLORS;
const mat=(color,extra={})=>new THREE.MeshStandardMaterial({color,roughness:.86,metalness:0,...extra});
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const toWorld=Solar.planToWorld,planScale=Solar.PLAN_SCALE;
const boundary=Solar.PLAN_BOUNDARY_WORLD;
const daylightBackground='#d2e0e1';
function renderingProfile(){
  const touch=Boolean(window.matchMedia?.('(pointer: coarse)').matches||navigator.maxTouchPoints>0);
  const mobile=window.innerWidth<=760||(touch&&window.innerWidth<=1024);
  const limited=(navigator.deviceMemory>0&&navigator.deviceMemory<=4)||(navigator.hardwareConcurrency>0&&navigator.hardwareConcurrency<=4);
  return{touch,mobile,pixelRatio:Math.min(window.devicePixelRatio||1,mobile?1.5:2),shadowSize:mobile&&limited?1024:2048};
}
function bounds(poly){const xs=poly.map(p=>p[0]),zs=poly.map(p=>p[1]),minX=Math.min(...xs),maxX=Math.max(...xs),minZ=Math.min(...zs),maxZ=Math.max(...zs);return{minX,maxX,minZ,maxZ,x:(minX+maxX)/2,z:(minZ+maxZ)/2,w:maxX-minX,d:maxZ-minZ};}
function edgeDistance(x,z,a,b){const dx=b[0]-a[0],dz=b[1]-a[1],len=dx*dx+dz*dz,t=len?clamp(((x-a[0])*dx+(z-a[1])*dz)/len,0,1):0;return Math.hypot(x-a[0]-t*dx,z-a[1]-t*dz);}
function withinTower(x,z,padding){
  return BUILDINGS.some(b=>Solar.pointInPolygon(x,z,b.footprint)||b.footprint.some((a,i)=>edgeDistance(x,z,a,b.footprint[(i+1)%b.footprint.length])<=padding));
}
function tracePath(path,poly){poly.forEach(([x,z],i)=>i?path.lineTo(x,z):path.moveTo(x,z));path.closePath();return path;}
function shapeOf(poly,holes=[]){const shape=tracePath(new THREE.Shape(),poly);shape.holes=holes.map(hole=>tracePath(new THREE.Path(),hole));return shape;}
const closedPoints=(poly,y)=>[...poly,poly[0]].map(([x,z])=>new THREE.Vector3(x,y,z));

/** World polygon prisms exactly match the numerical occlusion engine. +X east, +Z south. */
export class SolarScene{
  constructor(container,{onSelect=()=>{},onCameraChange=()=>{}}={}){
    this.container=container;this.onSelect=onSelect;this.onCameraChange=onCameraChange;this.options={labels:true,unitColors:false,context:true,sunPath:true,scale:1,planOverlay:false};this.currentSun={day:355,hour:12,year:DEFAULT_YEAR};this.selected=null;this.disposed=false;this.labels=[];this.pickMeshes=[];
    this.plotBounds=bounds(boundary);
    this.checkBounds=bounds([...boundary,...Solar.PODIUMS.flatMap(part=>part.footprint)]);
    this.span=Math.max(this.plotBounds.w,this.plotBounds.d);this.scene=new THREE.Scene();this.scene.background=new THREE.Color(daylightBackground);this.fog=new THREE.Fog(daylightBackground,this.span*2.6,this.span*6);this.scene.fog=this.fog;
    this.perspectiveCamera=new THREE.PerspectiveCamera(43,1,.3,3000);this.orthographicCamera=new THREE.OrthographicCamera(-200,200,200,-200,.3,3000);this.orthographicCamera.up.set(0,0,-1);this.camera=this.perspectiveCamera;
    this.renderProfile=renderingProfile();this.inViewport=true;this.running=false;this.frame=null;this.boundAnimate=()=>this.animate();this.activePointers=new Set();
    this.renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true,powerPreference:this.renderProfile.mobile?'default':'high-performance'});this.renderer.setPixelRatio(this.renderProfile.pixelRatio);this.renderer.outputColorSpace=THREE.SRGBColorSpace;this.renderer.toneMapping=THREE.ACESFilmicToneMapping;this.renderer.toneMappingExposure=1.12;this.renderer.shadowMap.enabled=true;this.renderer.shadowMap.type=THREE.PCFSoftShadowMap;this.renderer.shadowMap.autoUpdate=false;this.renderer.shadowMap.needsUpdate=true;
    this.renderer.domElement.style.cssText='display:block;width:100%;height:100%;outline:none;touch-action:none;';this.renderer.domElement.setAttribute('aria-label','按总平图轮廓建立的小区三维模型。单指拖动旋转，双指缩放和平移，轻触选择楼栋；鼠标拖动旋转、滚轮缩放。在模型外滑动可滚动页面。');this.renderer.domElement.tabIndex=0;container.appendChild(this.renderer.domElement);
    this.labelLayer=document.createElement('div');this.labelLayer.className='scene-label-layer';this.labelLayer.style.cssText='position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:1;';container.appendChild(this.labelLayer);this.configureControls();
    this.ambient=new THREE.HemisphereLight('#e9f2ff','#a79c8d',2.2);this.scene.add(this.ambient);this.sun=new THREE.DirectionalLight('#fff3dc',3.5);this.sun.castShadow=true;this.sun.shadow.mapSize.set(this.renderProfile.shadowSize,this.renderProfile.shadowSize);const extent=Math.max(260,this.span*1.2);Object.assign(this.sun.shadow.camera,{left:-extent,right:extent,top:extent,bottom:-extent,near:1,far:1600});this.sun.shadow.normalBias=.13;this.sun.shadow.bias=-.00006;this.sun.shadow.radius=3;this.scene.add(this.sun,this.sun.target);
    for(const name of ['staticGroup','residentialGroup','facadeDetails','podiumGroup','landscapeGroup','surroundingGroup','roofColors','sunGroup','selectionGroup','planTraces']){this[name]=new THREE.Group();this.scene.add(this[name]);}
    const anisotropy=Math.min(this.renderer.capabilities.getMaxAnisotropy(),4);
    this.facades=new Map(BUILDINGS.map(b=>[b.no,makeFacade(b,anisotropy)]));
    this.shopFacade=makeShopFacade();
    this.buildGround();this.buildBuildings();this.buildPodiums();this.buildContext();this.buildPlanOverlay();this.buildSun();this.raycaster=new THREE.Raycaster();this.pointer=new THREE.Vector2();
    this.boundDown=e=>{this.activePointers.add(e.pointerId);this.pointerDown=this.activePointers.size===1?{x:e.clientX,y:e.clientY,time:performance.now(),button:e.button,pointerId:e.pointerId,moved:false}:null;};
    this.boundMove=e=>{const d=this.pointerDown;if(d&&d.pointerId===e.pointerId&&Math.hypot(e.clientX-d.x,e.clientY-d.y)>(e.pointerType==='touch'?9:5))d.moved=true;};
    this.boundUp=e=>{if(this.activePointers.size===1&&this.pointerDown?.pointerId===e.pointerId)this.handlePick(e);this.activePointers.delete(e.pointerId);this.pointerDown=null;};
    this.boundCancel=e=>{this.activePointers.delete(e.pointerId);this.pointerDown=null;};
    this.renderer.domElement.addEventListener('pointerdown',this.boundDown);this.renderer.domElement.addEventListener('pointermove',this.boundMove,{passive:true});this.renderer.domElement.addEventListener('pointerup',this.boundUp);this.renderer.domElement.addEventListener('pointercancel',this.boundCancel);
    this.observer=new ResizeObserver(()=>this.resize());this.observer.observe(container);this.resize();this.view('perspective');this.setSun(355,12);
    this.boundVisibility=()=>this.updateRenderingState();document.addEventListener('visibilitychange',this.boundVisibility);
    if(typeof IntersectionObserver!=='undefined'){this.intersectionObserver=new IntersectionObserver(entries=>{const entry=entries.find(e=>e.target===this.container);if(entry){this.inViewport=entry.isIntersecting&&entry.intersectionRatio>0;this.updateRenderingState();}},{threshold:0});this.intersectionObserver.observe(container);}
    this.updateRenderingState();
  }
  configureControls(top=false){this.controls?.dispose();this.activePointers?.clear();this.pointerDown=null;this.controls=new OrbitControls(this.camera,this.renderer.domElement);Object.assign(this.controls,{enableDamping:true,dampingFactor:.08,minDistance:Math.max(3,this.span*.12),maxDistance:this.span*7,minZoom:.35,maxZoom:6,maxPolarAngle:top?Math.PI:Math.PI/2-.035,minPolarAngle:top?0:.00001,screenSpacePanning:true,rotateSpeed:.65,zoomSpeed:.9,enableRotate:!top,enablePan:true});this.controls.touches.ONE=top?THREE.TOUCH.PAN:THREE.TOUCH.ROTATE;this.controls.touches.TWO=THREE.TOUCH.DOLLY_PAN;}
  meshBox(group,x,y,z,w,h,d,material,cast=true){const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);m.position.set(x,y,z);m.castShadow=cast;m.receiveShadow=true;group.add(m);return m;}
  prism(group,poly,bottom,height,materials,cast=true,uvGenerator,holes=[]){
    const config={depth:height,bevelEnabled:false,curveSegments:1,steps:1};
    if(uvGenerator)config.UVGenerator=uvGenerator;
    const m=new THREE.Mesh(new THREE.ExtrudeGeometry(shapeOf(poly,holes),config),materials);m.rotation.x=Math.PI/2;m.position.y=bottom+height;m.castShadow=cast;m.receiveShadow=true;group.add(m);return m;
  }
  flat(group,poly,y,material){const m=new THREE.Mesh(new THREE.ShapeGeometry(shapeOf(poly)),material);m.rotation.x=Math.PI/2;m.position.y=y;m.receiveShadow=true;group.add(m);return m;}
  outline(group,poly,y,color,opacity=1){const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints(closedPoints(poly,y)),new THREE.LineBasicMaterial({color,transparent:opacity<1,opacity}));group.add(line);return line;}
  label(text,position,{type='context',no=null,priority=0}={}){
    const el=document.createElement(no?'button':'div');el.className=`world-label world-label-${type}`;el.textContent=text;
    if(no){el.type='button';el.setAttribute('aria-label',`选择 ${no} 楼`);el.style.cssText='position:absolute;padding:5px 8px;background:rgba(255,255,255,.95);border:1px solid #76584040;border-radius:7px;color:#4e3b2e;box-shadow:0 3px 10px #283e2b12;font:600 11px/1.1 system-ui,sans-serif;white-space:nowrap;pointer-events:auto;cursor:pointer;transform:translate(-50%,-100%);';el.addEventListener('click',e=>{e.stopPropagation();this.onSelect(no);});}
    else el.style.cssText=`position:absolute;color:${type==='road'?'#61584d':'#61584d'};font:500 10px/1.2 system-ui,sans-serif;letter-spacing:${type==='road'?'2px':'.3px'};white-space:nowrap;transform:translate(-50%,-50%);text-shadow:0 1px 4px #fff,0 -1px 4px #fff;`;
    this.labelLayer.appendChild(el);const l={el,position:position.clone(),type,no,priority,visible:true};this.labels.push(l);return l;
  }
  clearGroup(group){for(const c of [...group.children]){group.remove(c);c.traverse(o=>{o.geometry?.dispose();(Array.isArray(o.material)?o.material:[o.material]).filter(Boolean).forEach(m=>m.dispose());});}}

  buildGround(){
    const ground=new THREE.Mesh(new THREE.PlaneGeometry(this.span*10,this.span*10),mat('#c7c9bb'));ground.rotation.x=-Math.PI/2;ground.position.y=-.18;ground.receiveShadow=true;this.staticGroup.add(ground);
    this.prism(this.staticGroup,boundary,GROUND_HEIGHT-.09,.09,mat('#d4cbb7'),false);
    this.outline(this.staticGroup,boundary,GROUND_HEIGHT+.055,'#bf6c55',.92);
    const asphalt=mat('#788889');
    for(const road of Plan.PLAN_ROADS){
      const center=new THREE.CatmullRomCurve3(road.points.map(point=>{
        const [x,z]=toWorld(point);return new THREE.Vector3(x,-.04,z);
      })).getPoints(road.points.length*6);
      const positions=[],indices=[],halfWidth=road.width*planScale/2;
      center.forEach((point,index)=>{
        const prev=center[Math.max(0,index-1)],next=center[Math.min(center.length-1,index+1)];
        const direction=next.clone().sub(prev).normalize();
        positions.push(point.x-direction.z*halfWidth,point.y,point.z+direction.x*halfWidth,
          point.x+direction.z*halfWidth,point.y,point.z-direction.x*halfWidth);
        if(index>0){const i=index*2;indices.push(i-2,i,i-1,i-1,i,i+1);}
      });
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
      geometry.setIndex(indices);geometry.computeVertexNormals();
      const roadMesh=new THREE.Mesh(geometry,asphalt);roadMesh.receiveShadow=true;this.staticGroup.add(roadMesh);
      const markings=center.map(p=>new THREE.Vector3(p.x,.04,p.z));
      const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints(markings),new THREE.LineDashedMaterial({color:'#f5f6f0',dashSize:5,gapSize:4}));
      line.computeLineDistances();this.staticGroup.add(line);
      const p=center[Math.floor(center.length/2)];
      this.label(road.name,new THREE.Vector3(p.x,.2,p.z),{type:'road'});
    }
    let gardenLevel=GROUND_HEIGHT+.015;
    for(const garden of Plan.PLAN_GARDENS){
      this.flat(this.landscapeGroup,garden.polygon.map(toWorld),gardenLevel,mat(garden.color||'#aab998',{side:THREE.DoubleSide}));
      gardenLevel+=.002;
    }
    this.addTrees(Plan.PLAN_TREES.map(toWorld),this.landscapeGroup);
    this.buildEntrance();
    this.label('N 北',new THREE.Vector3(this.plotBounds.maxX+12,.8,this.plotBounds.minZ-12),{type:'cardinal'});
  }
  buildEntrance(){
    const [x,z]=toWorld([838,402]);
    const entry=new THREE.Group();
    entry.position.set(x,GROUND_HEIGHT,z);
    entry.rotation.y=19*Math.PI/180+Solar.PLAN_ANGLE;
    this.landscapeGroup.add(entry);
    const stone=mat('#e2d8c5'),bronze=mat('#a88765'),glass=mat('#758a89',{roughness:.42});
    this.meshBox(entry,0,6.94,0,28,.48,6,stone,false);
    this.meshBox(entry,0,6.64,0,27.7,.15,5.9,bronze,false);
    this.meshBox(entry,0,.16,0,28.5,.32,6.3,stone,false);
    for(const position of [-12,-8.3,8.3,12])this.meshBox(entry,position,3.4,0,.56,6.7,1.1,stone,false);
    for(const position of [-10.3,10.3])this.meshBox(entry,position,2.98,0,3.1,5.6,.24,glass,false);
    this.label('北侧门庭',new THREE.Vector3(x,7.3,z),{type:'entrance'});
  }
  addTrees(points,group,scale=1,ground=GROUND_HEIGHT){
    const sites=points.filter(([x,z])=>!withinTower(x,z,2*scale));
    if(!sites.length)return;
    const foliage=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.55,2),mat('#ffffff'),sites.length*3);
    const trunks=new THREE.InstancedMesh(new THREE.CylinderGeometry(.13,.24,2.9,6),mat('#6b6655'),sites.length);
    const plant=new THREE.Object3D(),greens=['#506c3d','#678346','#829655','#5b763e','#7f8c54'];
    sites.forEach(([x,z],i)=>{
      const size=scale*(.77+(Math.sin(x*3+z)*.5+.5)*.43);
      plant.position.set(x,ground+1.45*size,z);plant.scale.setScalar(size);plant.updateMatrix();trunks.setMatrixAt(i,plant.matrix);
      for(let cluster=0;cluster<3;cluster++){
        const angle=i*.7+cluster*2.4;
        const radius=cluster===0?0:.82*size;
        plant.position.set(x+radius*Math.cos(angle),ground+(cluster===0?3.7:2.95)*size,z+radius*Math.sin(angle));
        plant.scale.set(size,(cluster===0?1.20:.79)*size,size);plant.rotation.y=angle;plant.updateMatrix();
        foliage.setMatrixAt(i*3+cluster,plant.matrix);foliage.setColorAt(i*3+cluster,new THREE.Color(greens[(i+cluster)%greens.length]));
      }
    });
    foliage.receiveShadow=true;trunks.receiveShadow=true;group.add(foliage,trunks);
  }

  buildBuildings(){
    this.clearGroup(this.residentialGroup);this.clearGroup(this.roofColors);this.clearGroup(this.facadeDetails);
    this.labels=this.labels.filter(l=>{if(l.no){l.el.remove();return false;}return true;});
    this.pickMeshes=this.pickMeshes.filter(m=>m.parent===this.podiumGroup);
    for(const b of BUILDINGS){
      const bottom=getBottom(b),height=getHeight(b,this.options.scale),roofY=bottom+height;
      const {texture,uvGenerator,walls}=this.facades.get(b.no);
      const roof=mat(ROOF_COLOR),wall=mat('#fff',{map:texture,roughness:.67});
      const tower=this.prism(this.residentialGroup,b.footprint,bottom,height,[roof,wall],true,uvGenerator);
      tower.userData.no=b.no;this.pickMeshes.push(tower);
      this.facadeDetails.add(makeFacadeDetails(b,walls,bottom,roofY,this.options.scale));
      this.buildUnitRoof(b,roofY+.035);
      this.label(`${b.no} · ${b.floors}F`,new THREE.Vector3(b.x,roofY+5,b.z),{type:'building',no:b.no,priority:1});
    }
    this.syncLayers();
    if(this.selected)this.setSelection(this.selected.no,this.selected.floor,this.selected.unit,this.selected.facade,this.selected.windowHeight);
  }
  buildUnitRoof(b,y){
    // Clip triangulated faces to unit strips; roofs retain every real facade recess.
    const local=b.localFootprint,triangles=THREE.ShapeUtils.triangulateShape(local.map(([x,z])=>new THREE.Vector2(x,z)),[]),min=Math.min(...local.map(p=>p[0])),max=Math.max(...local.map(p=>p[0])),span=max-min,c=Math.cos(b.rotation||0),s=Math.sin(b.rotation||0);
    const clip=(poly,x,greater)=>{const out=[];for(let i=0;i<poly.length;i++){const a=poly[i],d=poly[(i+1)%poly.length],ai=greater?a[0]>=x:a[0]<=x,di=greater?d[0]>=x:d[0]<=x;if(ai)out.push(a);if(ai!==di){const t=(x-a[0])/(d[0]-a[0]);out.push([x,a[1]+t*(d[1]-a[1])]);}}return out;};
    b.units.forEach((unit,index)=>{const v=[],lo=min+span*index/b.units.length,hi=min+span*(index+1)/b.units.length;for(const t of triangles){let p=t.map(i=>local[i]);p=clip(p,lo,true);p=clip(p,hi,false);for(let k=1;k<p.length-1;k++)for(const[x,z]of[p[0],p[k+1],p[k]])v.push(b.x+c*x+s*z,y,b.z-s*x+c*z);}if(v.length){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));g.computeVertexNormals();const roof=new THREE.Mesh(g,mat(COLORS[unit]??ROOF_COLOR,{side:THREE.DoubleSide}));roof.receiveShadow=true;this.roofColors.add(roof);}});
  }
  buildPodiums(){
    for(const part of Solar.PODIUMS){
      const shop=part.id.startsWith('shop-');
      const wall=shop?mat('#fff',{map:this.shopFacade.texture}):mat(part.external?'#82958d':'#b39d83');
      this.prism(this.podiumGroup,part.footprint,part.bottom,part.height,
        [mat(part.external?'#a0aba0':'#c5af91'),wall],true,shop?this.shopFacade.uvGenerator:undefined,part.holes);
      if(part.external)this.label(part.name,new THREE.Vector3(part.x,part.bottom+part.height+.5,part.z),{type:'external'});
    }
  }
  buildContext(){
    for(const site of Plan.PLAN_CONTEXT){
      const polygon=site.polygon.map(toWorld),center=bounds(polygon);
      if(site.outline)this.outline(this.surroundingGroup,polygon,19.1,'#516d69');
      else this.flat(this.surroundingGroup,polygon,-.025,mat('#aeb9ad',{side:THREE.DoubleSide}));
      if(site.name)this.label(site.name,new THREE.Vector3(center.x,.2,center.z),{type:'surrounding'});
    }
  }
  buildPlanOverlay(){
    const image=document.getElementById('planTexture');
    if(!image?.getAttribute('src'))return;
    const build=()=>{
      if(this.disposed||this.planOverlayMesh)return;
      const w=image.naturalWidth,h=image.naturalHeight,center=toWorld([w/2,h/2]);
      this.planTexture=new THREE.Texture(image);
      this.planTexture.colorSpace=THREE.SRGBColorSpace;
      this.planTexture.anisotropy=Math.min(this.renderer.capabilities.getMaxAnisotropy(),4);
      this.planTexture.needsUpdate=true;
      const baseY=GROUND_HEIGHT+.08;
      const m=new THREE.Mesh(new THREE.PlaneGeometry(w*planScale,h*planScale),
        new THREE.MeshBasicMaterial({map:this.planTexture,toneMapped:false}));
      m.rotation.x=-Math.PI/2;
      m.rotateOnWorldAxis(new THREE.Vector3(0,1,0),Solar.PLAN_ANGLE);
      m.position.set(center[0],baseY,center[1]);
      m.visible=this.options.planOverlay;
      this.staticGroup.add(m);
      this.planOverlayMesh=m;
      for(const part of Solar.PODIUMS){
        const color=part.external?'#4e716b':'#aa754e';
        this.outline(this.planTraces,part.footprint,baseY+.04,color);
        for(const hole of part.holes)this.outline(this.planTraces,hole,baseY+.04,color);
      }
      for(const b of BUILDINGS){
        this.flat(this.planTraces,b.footprint,baseY+.05,new THREE.MeshBasicMaterial({
          color:'#329492',side:THREE.DoubleSide,transparent:true,opacity:.22,depthWrite:false,toneMapped:false,
        }));
        this.outline(this.planTraces,b.footprint,baseY+.06,'#006660');
      }
      this.outline(this.planTraces,boundary,baseY+.07,'#b92821');
    };
    if(image.complete&&image.naturalWidth)build();else image.addEventListener('load',build,{once:true});
  }
  buildSun(){
    this.sunRadius=Math.max(200,this.span*.85);this.sunBall=new THREE.Mesh(new THREE.SphereGeometry(3.7,20,12),new THREE.MeshBasicMaterial({color:'#f8b94f'}));this.sunGroup.add(this.sunBall);const canvas=document.createElement('canvas');canvas.width=canvas.height=128;const c=canvas.getContext('2d'),g=c.createRadialGradient(64,64,5,64,64,63);g.addColorStop(0,'rgba(255,206,93,.7)');g.addColorStop(.25,'rgba(255,202,95,.4)');g.addColorStop(1,'rgba(255,202,95,0)');c.fillStyle=g;c.fillRect(0,0,128,128);this.glowTexture=new THREE.CanvasTexture(canvas);this.sunGlow=new THREE.Sprite(new THREE.SpriteMaterial({map:this.glowTexture,transparent:true,depthWrite:false,opacity:.9}));this.sunGlow.scale.set(28,28,1);this.sunGroup.add(this.sunGlow);this.pathLine=new THREE.Line(new THREE.BufferGeometry(),new THREE.LineDashedMaterial({color:'#caa36a',dashSize:3,gapSize:2.2,transparent:true,opacity:.65}));this.sunGroup.add(this.pathLine);this.sunLabel=this.label('☀',new THREE.Vector3(),{type:'sun'});this.sunLabel.el.style.fontSize='16px';this.sunLabel.el.style.color='#ad772f';
  }
  setSun(day,hour,year=DEFAULT_YEAR){
    const changed=this.currentSun.day!==day||this.currentSun.year!==year||!this.pathBuilt;this.currentSun={day,hour,year};const p=getSun(day,hour,year),dir=new THREE.Vector3(p.dir.x,p.dir.y,p.dir.z);this.sun.position.copy(dir.clone().multiplyScalar(650));this.renderer.shadowMap.needsUpdate=true;this.sun.intensity=p.daylight?3.3*Math.pow(Math.max(.03,dir.y),.22):0;this.ambient.intensity=p.daylight?2.1:.7;const bg=new THREE.Color(p.daylight?daylightBackground:'#a8b9c9');this.scene.background.copy(bg);this.fog.color.copy(bg);this.sunBall.position.copy(dir.clone().multiplyScalar(this.sunRadius));this.sunGlow.position.copy(this.sunBall.position);this.sunBall.visible=this.sunGlow.visible=p.daylight;this.sunLabel.visible=p.daylight&&this.options.sunPath;this.sunLabel.position.copy(this.sunBall.position).add(new THREE.Vector3(0,9,0));
    if(changed){const points=[];for(let h=4;h<=20;h+=.1){const q=getSun(day,h,year);if(q.daylight)points.push(new THREE.Vector3(q.dir.x*this.sunRadius,q.dir.y*this.sunRadius,q.dir.z*this.sunRadius));}this.pathLine.geometry.dispose();this.pathLine.geometry=new THREE.BufferGeometry().setFromPoints(points);this.pathLine.computeLineDistances();this.pathBuilt=true;}this.updateSelectionRay();return p;
  }
  setSelection(no,floor,unit=0,facade='S',windowHeight=1.5){this.selected={no,floor,unit,facade,windowHeight};this.updateSelection();for(const l of this.labels)if(l.no){const active=l.no===no;l.el.style.background=active?'#754b34':'rgba(255,255,255,.95)';l.el.style.color=active?'#fff':'#4e3b2e';l.el.style.borderColor=active?'#754b34':'#76584040';}}
  updateSelection(){
    this.clearGroup(this.selectionGroup);this.samplePoint=null;this.selectionRay=null;if(!this.selected)return;const{no,floor,unit,facade,windowHeight}=this.selected,b=BUILDINGS.find(b=>b.no===no);if(!b)return;const y=getFloorY(b,floor,this.options.scale,0),h=b.floorHeight*this.options.scale,shell=this.prism(this.selectionGroup,b.footprint,y,h,new THREE.MeshBasicMaterial({color:'#f1a34e',transparent:true,opacity:.23,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,side:THREE.DoubleSide}),false);shell.renderOrder=3;this.outline(this.selectionGroup,b.footprint,y+.04,'#ed8a2f');this.outline(this.selectionGroup,b.footprint,y+h-.04,'#ed8a2f');const point=samplePoint(b,floor,unit,facade,this.options.scale,windowHeight);this.samplePoint=new THREE.Vector3(point.x,point.y,point.z);const dot=new THREE.Mesh(new THREE.SphereGeometry(.8,12,8),new THREE.MeshBasicMaterial({color:'#ff8b25',depthTest:false}));dot.position.copy(this.samplePoint);dot.renderOrder=10;this.selectionGroup.add(dot);this.selectionRay=new THREE.Line(new THREE.BufferGeometry(),new THREE.LineDashedMaterial({color:'#e49235',dashSize:2,gapSize:1.3,transparent:true,opacity:.85}));this.selectionGroup.add(this.selectionRay);this.updateSelectionRay();
  }
  updateSelectionRay(){
    if(!this.samplePoint||!this.selectionRay)return;
    const {no,floor,unit,facade,windowHeight}=this.selected;
    const {day,hour,year}=this.currentSun;
    const hit=Solar.probe(BUILDINGS.find(b=>b.no===no),floor,unit,facade,day,hour,{year,windowHeight,scale:this.options.scale});
    this.selectionRay.visible=this.options.sunPath&&(hit.lit||hit.reason==='blocked');
    if(!this.selectionRay.visible)return;
    const {x,y,z}=hit.sun.dir;
    const end=this.samplePoint.clone().addScaledVector(new THREE.Vector3(x,y,z),hit.distance??85);
    this.selectionRay.geometry.dispose();
    this.selectionRay.geometry=new THREE.BufferGeometry().setFromPoints([this.samplePoint,end]);
    this.selectionRay.computeLineDistances();
  }
  syncLayers(){
    const {unitColors,context,planOverlay}=this.options;
    this.roofColors.visible=unitColors&&!planOverlay;
    this.residentialGroup.visible=!planOverlay;
    this.podiumGroup.visible=!planOverlay;
    this.selectionGroup.visible=!planOverlay;
    this.planTraces.visible=planOverlay;
    this.facadeDetails.visible=!unitColors&&!planOverlay&&this.currentView!=='top';
    this.landscapeGroup.visible=!planOverlay;
    this.surroundingGroup.visible=context&&!planOverlay;
    if(this.planOverlayMesh)this.planOverlayMesh.visible=planOverlay;
  }
  setOptions(next={}){const old=this.options.scale;this.options={...this.options,...next};this.options.scale=clamp(Number(this.options.scale)||1,.7,1.3);if(old!==this.options.scale)this.buildBuildings();this.syncLayers();this.sunGroup.visible=this.options.sunPath;this.sunLabel.visible=this.options.sunPath&&getSun(this.currentSun.day,this.currentSun.hour,this.currentSun.year).daylight;this.updateSelectionRay();this.renderer.shadowMap.needsUpdate=true;}
  handlePick(e){const d=this.pointerDown;if(!d||d.moved||d.button!==0||Math.hypot(e.clientX-d.x,e.clientY-d.y)>(e.pointerType==='touch'?9:5)||performance.now()-d.time>600)return;const r=this.renderer.domElement.getBoundingClientRect();this.camera.updateMatrixWorld(true);this.pointer.set((e.clientX-r.left)/r.width*2-1,-((e.clientY-r.top)/r.height)*2+1);this.raycaster.setFromCamera(this.pointer,this.camera);const hit=this.raycaster.intersectObjects(this.pickMeshes,false)[0];if(hit?.object.userData.no)this.onSelect(hit.object.userData.no);}
  resize(){
    if(this.disposed)return;
    const profile=renderingProfile();
    if(profile.pixelRatio!==this.renderProfile.pixelRatio)this.renderer.setPixelRatio(profile.pixelRatio);
    if(profile.shadowSize!==this.renderProfile.shadowSize){this.sun.shadow.map?.dispose();this.sun.shadow.map=null;this.sun.shadow.mapPass?.dispose();this.sun.shadow.mapPass=null;this.sun.shadow.mapSize.set(profile.shadowSize,profile.shadowSize);this.renderer.shadowMap.needsUpdate=true;}
    this.renderProfile=profile;this.width=Math.max(1,this.container.clientWidth);this.height=Math.max(1,this.container.clientHeight);const aspect=this.width/this.height;this.renderer.setSize(this.width,this.height,false);this.perspectiveCamera.aspect=aspect;this.perspectiveCamera.updateProjectionMatrix();
    const box=this.options.planOverlay?this.checkBounds:this.plotBounds;
    const h=Math.max(box.d*1.23,box.w*1.11/aspect);
    this.orthographicCamera.left=-h*aspect/2;this.orthographicCamera.right=h*aspect/2;this.orthographicCamera.top=h/2;this.orthographicCamera.bottom=-h/2;this.orthographicCamera.updateProjectionMatrix();
  }
  view(mode){
    this.currentView=mode;
    const top=mode==='top',p=top&&this.options.planOverlay?this.checkBounds:this.plotBounds;
    this.camera=top?this.orthographicCamera:this.perspectiveCamera;
    this.scene.fog=top?null:this.fog;
    this.configureControls(top);
    const tallest=Math.max(...BUILDINGS.map(b=>getBottom(b)+getHeight(b,this.options.scale)));
    const viewSpan=Math.max(this.span,tallest*1.25);
    const compact=this.perspectiveCamera.aspect<1.15;
    const targetY=GROUND_HEIGHT+tallest*(compact?.39:.26);
    if(top){
      this.resize();
      this.camera.position.set(p.x,GROUND_HEIGHT+tallest+viewSpan,p.z);this.camera.zoom=1;this.camera.updateProjectionMatrix();
      this.controls.target.set(p.x,0,p.z);
    }else if(mode==='south'){
      this.camera.position.set(p.x,targetY+viewSpan*.46,p.z+viewSpan*(compact?1.8:1.55));this.controls.target.set(p.x,targetY,p.z);
    }else{
      const d=viewSpan*Math.max(compact?1.49:1.34,1.07/this.perspectiveCamera.aspect),v=new THREE.Vector3(.73,1.30,1.68).normalize();
      this.camera.position.set(p.x+v.x*d,targetY+v.y*d,p.z+v.z*d);this.controls.target.set(p.x,targetY,p.z);
    }
    this.syncLayers();
    this.controls.update();
  }
  zoom(delta){if(this.camera.isOrthographicCamera){this.camera.zoom=clamp(this.camera.zoom*(delta>0?1.22:.82),.35,6);this.camera.updateProjectionMatrix();}else{const o=this.camera.position.clone().sub(this.controls.target);o.multiplyScalar(delta>0?.82:1.22);o.setLength(clamp(o.length(),50,1300));this.camera.position.copy(this.controls.target).add(o);}this.controls.update();}
  capture(){this.controls.update();this.camera.updateMatrixWorld(true);this.renderer.render(this.scene,this.camera);return this.renderer.domElement.toDataURL('image/png');}
  updateRenderingState(){
    if(this.disposed)return;
    const shouldRun=this.inViewport&&!document.hidden;
    if(!shouldRun){this.running=false;cancelAnimationFrame(this.frame);this.frame=null;this.activePointers.clear();this.pointerDown=null;return;}
    if(this.running)return;
    this.running=true;this.resize();this.controls.update();this.camera.updateMatrixWorld(true);this.scene.updateMatrixWorld(true);this.renderer.shadowMap.needsUpdate=true;this.animate();
  }
  animate(){
    if(this.disposed||!this.running)return;
    this.frame=requestAnimationFrame(this.boundAnimate);
    this.controls.update();this.camera.updateMatrixWorld(true);
    this.renderer.render(this.scene,this.camera);
    const projected=new THREE.Vector3(),rects=[];
    const activeNo=this.selected?.no;
    const priority=label=>label.no&&label.no===activeNo?10:label.priority;
    for(const label of [...this.labels].sort((a,b)=>priority(b)-priority(a))){
      const {el,no,type}=label;
      const show=label.visible&&(no?this.options.labels:type==='surrounding'?this.surroundingGroup.visible:
        !['road','entrance','external','cardinal','sun'].includes(type)||!this.options.planOverlay);
      if(!show){el.style.display='none';continue;}
      projected.copy(label.position).project(this.camera);
      const x=(projected.x*.5+.5)*this.width,y=(-projected.y*.5+.5)*this.height;
      if(projected.z>1||projected.z<-1||x<-40||x>this.width+40||y<-20||y>this.height+20){
        el.style.display='none';continue;
      }
      if(no){
        const b=BUILDINGS.find(b=>b.no===no);
        const caption=this.width<500?no:`${no} · ${b.floors}F`;
        if(el.textContent!==caption)el.textContent=caption;
      }
      el.style.display='block';el.style.left=`${x}px`;el.style.top=`${y}px`;
      el.style.zIndex=no===activeNo?'4':no?'3':'1';
      const w=el.offsetWidth||40,h=el.offsetHeight||20;
      const rect={left:x-w/2-3,right:x+w/2+3,top:y-(no?h:h/2)-2,bottom:y+(no?0:h/2)+2};
      if(type!=='sun'&&rects.some(r=>r.left<rect.right&&r.right>rect.left&&r.top<rect.bottom&&r.bottom>rect.top)){
        el.style.display='none';continue;
      }
      if(type!=='sun')rects.push(rect);
    }
    const degrees=this.currentView==='top'?0:this.controls.getAzimuthalAngle()*180/Math.PI;if(this.lastAngle===undefined||Math.abs(degrees-this.lastAngle)>.25){this.lastAngle=degrees;this.onCameraChange(degrees);}
  }
  dispose(){this.disposed=true;this.running=false;cancelAnimationFrame(this.frame);this.frame=null;this.observer.disconnect();this.intersectionObserver?.disconnect();document.removeEventListener('visibilitychange',this.boundVisibility);this.controls.dispose();this.activePointers.clear();this.renderer.domElement.removeEventListener('pointerdown',this.boundDown);this.renderer.domElement.removeEventListener('pointermove',this.boundMove);this.renderer.domElement.removeEventListener('pointerup',this.boundUp);this.renderer.domElement.removeEventListener('pointercancel',this.boundCancel);this.scene.traverse(o=>{o.geometry?.dispose();(Array.isArray(o.material)?o.material:[o.material]).filter(Boolean).forEach(m=>m.dispose());});this.facades.forEach(({texture})=>texture.dispose());this.shopFacade.texture.dispose();this.glowTexture?.dispose();this.planTexture?.dispose();this.renderer.dispose();this.renderer.domElement.remove();this.labelLayer.remove();}
}
