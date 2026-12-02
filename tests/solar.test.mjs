import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  BUILDINGS, PODIUMS,
  PLAN_SCALE, PLOT_AREA, PLAN_BOUNDARY_WORLD, planToWorld, worldToPlan,
  getSun, daysInYear, dayToDate, dateToDay, getBottom, getHeight, getFloorY, getBlockers,
  samplePoint, sampleFrame, probe, daily, annual, heatSamples,
} from '../src/solar.js';
import { PROJECT, PLAN_ORIGIN, PLAN_NORTH_DEG, PLAN_BOUNDARY, PLAN_TOWERS, PLAN_PODIUMS } from '../src/plan-data.js';
import { polygonArea, pointInPolygon, makePrism, rayPrismDistance, rayBoxDistance, facadeWall } from '../src/geometry.js';

const northTower=BUILDINGS.find(b=>b.no==='1#');
const near=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<tol,`${a} should be within ${tol} of ${b}`);

test('site area uses the configured calibration and the image north vector becomes world north',()=>{
  near(polygonArea(PLAN_BOUNDARY_WORLD),PLOT_AREA,1e-6);
  if(PROJECT.calibration.method==='area')near(PLOT_AREA,PROJECT.calibration.area,1e-6);
  else near(PLAN_SCALE,PROJECT.calibration.metresPerPixel);
  assert.ok(Math.abs(PLOT_AREA/PROJECT.calibration.publishedArea-1)<.002);
  assert.ok(Math.abs(PROJECT.calibration.scaleBarPixels/50*PLAN_SCALE-1)<.02);
  const bearing=PLAN_NORTH_DEG*Math.PI/180;
  const north=planToWorld([PLAN_ORIGIN[0]+Math.sin(bearing),PLAN_ORIGIN[1]-Math.cos(bearing)]);
  near(north[0],0);near(north[1],-PLAN_SCALE);
});

test('every traced pixel vertex maps back exactly with no per-building rescaling',()=>{
  assert.equal(BUILDINGS.length,PLAN_TOWERS.length);
  for(const b of BUILDINGS){
    const traced=PLAN_TOWERS.find(t=>t.no===b.no);assert.equal(b.footprint.length,traced.polygon.length);
    b.footprint.forEach((p,i)=>{const px=worldToPlan(p);near(px[0],b.pixelFootprint[i][0]);near(px[1],b.pixelFootprint[i][1]);});
    near(polygonArea(b.footprint),polygonArea(traced.polygon)*PLAN_SCALE**2,1e-6);
    const c=Math.cos(b.rotation),s=Math.sin(b.rotation);
    b.localFootprint.forEach(([x,z],i)=>{near(b.x+c*x+s*z,b.footprint[i][0]);near(b.z-s*x+c*z,b.footprint[i][1]);});
  }
  for(const p of PODIUMS)p.footprint.forEach((v,i)=>{const xy=worldToPlan(v);near(xy[0],p.polygon[i][0]);near(xy[1],p.polygon[i][1]);});
  const roundtrip=planToWorld(worldToPlan([12,34]));near(roundtrip[0],12);near(roundtrip[1],34);
});

test('each building uses its configured floor and base dimensions',()=>{
  assert.deepEqual(BUILDINGS.map(b=>[b.no,b.floors]),[['1#',33],['2#',32],['3#',32],['5#',17],['6#',18],['7#',18]]);
  for(const b of BUILDINGS){
    near(getHeight(b),b.floors*3);
    near(getBottom(b)+PROJECT.elevationDatum,0);
    near(getFloorY(b,b.firstResidential,1,0),b.floorHeight);
    near(getFloorY(b,b.floors,1,0)+b.floorHeight,getBottom(b)+getHeight(b));
  }
  near(getHeight(northTower),99);
});

test('date conversion supports leap days without a local-timezone dependency',()=>{
  assert.equal(daysInYear(2026),365);assert.equal(daysInYear(2028),366);assert.equal(daysInYear(2100),365);assert.equal(daysInYear(2000),366);
  assert.equal(dayToDate(2028,60),'2028-02-29');assert.equal(dateToDay('2028-12-31'),366);assert.equal(dateToDay('2026-12-31'),365);
  assert.throws(()=>dateToDay('2026-02-29'),RangeError);
});

test('site latitude has expected winter and summer elevations',()=>{
  const noon=getSun(355,12,2026);near(noon.azDeg,180,0.001);near(noon.altDeg,90-PROJECT.latitude-23.44,0.2);
  near(getSun(172,12,2026).altDeg,90-PROJECT.latitude+23.44,0.2);assert.ok(getSun(80,9).dir.x>0);assert.ok(getSun(80,15).dir.x<0);
  assert.equal(getSun(355,5).daylight,false);assert.equal(getSun(355,5).shadowFactor,null);
  for(const hour of[5,9,12,16,19]){const{dir}=getSun(80,hour);near(Math.hypot(dir.x,dir.y,dir.z),1,1e-12);}
});

const L=[[0,0],[6,0],[6,2],[2,2],[2,6],[0,6]];
const Lprism=makePrism({no:'L',footprint:L,bottom:0,height:5});

test('concave notches remain empty rather than becoming filled bounding boxes',()=>{
  assert.equal(pointInPolygon(1,4,L),true);assert.equal(pointInPolygon(4,4,L),false);
  assert.equal(rayPrismDistance({x:4,y:10,z:4},{x:0,y:-1,z:0},Lprism),null);
  near(rayPrismDistance({x:1,y:10,z:4},{x:0,y:-1,z:0},Lprism),5);
  near(rayPrismDistance({x:4,y:1,z:4},{x:-1,y:0,z:0},Lprism),2);
  near(rayPrismDistance({x:4,y:1,z:4},{x:0,y:0,z:-1},Lprism),2);
  assert.equal(rayPrismDistance({x:1,y:1,z:1},{x:0,y:0,z:1},Lprism),0);
  assert.equal(rayPrismDistance({x:8,y:10,z:4},{x:-1,y:-.1,z:0},Lprism),null);
  near(rayBoxDistance({x:4,y:1,z:4},{x:-1,y:0,z:0},Lprism),2);
});

test('southern neighbors enter the same geometry used by the daily calculation',()=>{
  const outside=PODIUMS.filter(p=>p.external);
  assert.deepEqual(outside.map(p=>p.height),[23,22.7,18.5]);
  const b=BUILDINGS.find(b=>b.no==='6#');
  const options={year:2026,start:8,end:16,windowHeight:.9};
  const buildingsOnly=getBlockers().filter(p=>!outside.some(e=>e.id===p.no));
  const withNeighbors=daily(b,2,0,'S',20,options);
  const withoutNeighbors=daily(b,2,0,'S',20,{...options,blockers:buildingsOnly});
  assert.ok(withoutNeighbors.hours-withNeighbors.hours>=5/60-1e-8);
  assert.ok(withNeighbors.samples.some(s=>probe(b,2,0,'S',20,s.hour,options).blocker===outside[0].name));
});

test('traced buildings are simple polygons and the blockers are on the intended side of the redline',()=>{
  const side=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  for(const part of [...BUILDINGS,...PODIUMS]){
    const outline=part.footprint;
    assert.ok(outline.every(([x,z])=>pointInPolygon(x,z,PLAN_BOUNDARY_WORLD)===!part.external),part.no);
    for(const hole of part.holes??[])assert.ok(hole.every(([x,z])=>pointInPolygon(x,z,outline)),part.no);
    for(const ring of [outline,...(part.holes??[])]){
      for(let i=0;i<ring.length;i++)for(let j=i+2;j<ring.length;j++){
        if(i===0&&j===ring.length-1)continue;
        const a=ring[i],b=ring[i+1],c=ring[j],d=ring[(j+1)%ring.length];
        assert.ok(side(a,b,c)*side(a,b,d)>=-1e-9||side(c,d,a)*side(c,d,b)>=-1e-9,part.no);
      }
    }
  }
});

test('legacy simple box rays retain parallel, reverse and inside semantics',()=>{
  const box={min:{x:-1,y:0,z:10},max:{x:1,y:10,z:12}};
  assert.equal(rayBoxDistance({x:0,y:1,z:0},{x:0,y:0,z:1},box),10);assert.equal(rayBoxDistance({x:2,y:1,z:0},{x:0,y:0,z:1},box),null);
  assert.equal(rayBoxDistance({x:0,y:1,z:0},{x:0,y:0,z:-1},box),null);assert.equal(rayBoxDistance({x:0,y:1,z:11},{x:0,y:0,z:1},box),0);
});

test('polygon-prism intersections match independent Three.js extrusion raycasts',()=>{
  for(const b of BUILDINGS){
    const blocker=getBlockers().find(p=>p.no===b.no),shape=new THREE.Shape();
    b.footprint.forEach(([x,z],i)=>i?shape.lineTo(x,z):shape.moveTo(x,z));shape.closePath();
    const geometry=new THREE.ExtrudeGeometry(shape,{depth:blocker.height,bevelEnabled:false});
    const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
    mesh.rotation.x=Math.PI/2;mesh.position.y=blocker.bottom+blocker.height;mesh.updateMatrixWorld(true);
    for(const facade of['S','N','E','W'])for(let unit=0;unit<b.units.length;unit++){
      const frame=sampleFrame(b,3,unit,facade);
      for(const up of[0,.4,-.2]){
        const direction=new THREE.Vector3(-frame.normal.x,up,-frame.normal.z).normalize();
        const raycaster=new THREE.Raycaster(new THREE.Vector3(frame.point.x,frame.point.y,frame.point.z),direction);
        const hit=raycaster.intersectObject(mesh,false)[0]?.distance??null;
        const actual=rayPrismDistance(frame.point,{x:direction.x,y:direction.y,z:direction.z},blocker);
        if(hit===null)assert.equal(actual,null);else near(actual,hit,1e-4);
      }
    }
    geometry.dispose();mesh.material.dispose();
  }
});

test('representative points follow actual walls and are 0.3m outside their exterior',()=>{
  for(const b of BUILDINGS)for(const facade of['S','N','E','W'])for(let u=0;u<b.units.length;u++){
    const frame=sampleFrame(b,3,u,facade);
    assert.equal(pointInPolygon(frame.point.x,frame.point.z,b.footprint),false,`${b.no}/${facade}/${u} exterior`);
    assert.equal(pointInPolygon(frame.wallPoint.x,frame.wallPoint.z,b.footprint),true,`${b.no}/${facade}/${u} on wall`);
    near(Math.hypot(frame.point.x-frame.wallPoint.x,frame.point.z-frame.wallPoint.z),.3);near(Math.hypot(frame.normal.x,frame.normal.z),1);
    assert.deepEqual(samplePoint(b,3,u,facade),frame.point);
  }
  const stepped=[[0,0],[6,0],[6,2],[4,2],[4,3],[2,3],[2,6],[0,6]];
  near(facadeWall(stepped,'S',0,3).point[1],6);near(facadeWall(stepped,'S',1,3).point[1],3);near(facadeWall(stepped,'S',2,3).point[1],2);
});

test('all traced podiums participate at fixed heights without invented neighboring blockers',()=>{
  assert.equal(PODIUMS.length,PLAN_PODIUMS.length);
  assert.equal(getBlockers(1).length,BUILDINGS.length+PODIUMS.length);
  for(const p of PODIUMS){const box=getBlockers(1).find(b=>b.no===p.id);assert.equal(box.footprint,p.footprint);near(box.max.y,p.bottom+p.height);near(getBlockers(.8).find(b=>b.no===p.id).max.y,box.max.y);}
});

test('a concave tower can shade a recessed exterior face through exact geometry',()=>{
  const footprint=[[0,0],[8,0],[8,8],[6,8],[6,2],[2,2],[2,8],[0,8]];
  const own=makePrism({no:'self',footprint,bottom:0,height:100});
  assert.ok(rayPrismDistance({x:2.3,y:2,z:5},{x:1,y:0,z:0},own)>3);
  const wall=facadeWall(footprint,'S',0,4);assert.equal(wall.point[1],8);
});

test('five-minute integration produces matching intervals and bounded partial time bands',()=>{
  const b=BUILDINGS[0],data=daily(b,b.floors,0,'S',20,{start:8,end:16});
  assert.equal(data.samples.length,96);assert.ok(data.hours>=0&&data.hours<=8);near(data.hours,data.intervals.reduce((sum,[a,b])=>sum+b-a,0),1e-8);
  const partial=daily(b,b.floors,0,'S',20,{start:12,end:12.1});assert.ok(partial.hours>=0&&partial.hours<=.1+1e-9);
  const empty=daily(b,b.floors,0,'S',20,{start:16,end:16});assert.equal(empty.hours,0);assert.deepEqual(empty.intervals,[]);
  const lit=probe(b,b.floors,0,'S',20,5);
  if(!lit.sun.daylight)assert.equal(lit.reason,'night');
});

test('project layout responds to the selected floor and facade and matches leap-year daily totals',()=>{
  const low=annual(northTower,northTower.firstResidential,0,'S',{year:2028,start:8,end:16}),high=annual(northTower,northTower.floors,0,'S',{year:2028,start:8,end:16});
  assert.equal(high.length,366);assert.ok(high.every(d=>d.hours>=0&&d.hours<=8));
  assert.ok(high.some((d,i)=>d.hours>low[i].hours+.2),'raised windows should clear a traced blocker on some days');
  assert.ok(high.every((d,i)=>d.hours>=low[i].hours-1e-8));
  near(high[19].hours,daily(northTower,northTower.floors,0,'S',20,{year:2028,start:8,end:16}).hours);
  assert.notEqual(high[19].hours,daily(northTower,northTower.floors,0,'N',20,{year:2028,start:8,end:16}).hours);
  const heat=heatSamples(northTower,northTower.floors,0,'S',{year:2026,start:5,end:19,step:.25});assert.equal(heat.length,365);assert.equal(heat[0].samples.length,56);
});
