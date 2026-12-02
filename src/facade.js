import * as THREE from 'three';

export const ROOF_COLOR = '#b1b3ae';
const STONE = '#dbd7cf';
const BRONZE = '#b18b65';
const SOFFIT = '#c5a383';
const RAIL = '#4c5c6e';
const SPANDREL = '#45576c';

// A31 south elevation and close-up: broad blue-grey glazing, light vertical
// frames, champagne horizontal bands and dark screens at rounded roof edges.
function wallLayout(building) {
  const {localFootprint,localBounds:b}=building;
  return localFootprint.map(([x,z],i) => {
    const [nx,nz]=localFootprint[(i+1)%localFootprint.length];
    const dx=nx-x,dz=nz-z,length=Math.hypot(dx,dz);
    const normal=[dz/length,-dx/length];
    const south=normal[1]>.92,north=normal[1]<-.92;
    const end=Math.abs(normal[0])>.92&&Math.abs((x+nx)/2-(b.minX+b.maxX)/2)>b.w*.40;
    const bays=Math.max(1,Math.round(length/(end?3.4:3.05)));
    return {x,z,dx,dz,length,normal,south,north,end,bays};
  });
}

function paintWall(ctx,x,width,top,floor,base,floors,wall) {
  const {length,south,north,end,bays}=wall;
  const homes=floors*floor,bottom=top+homes;
  const glazed=length>=(end?2.8:2.42)&&(south||north||end);
  const fill=(color,left,y,w,h)=>{ctx.fillStyle=color;ctx.fillRect(left,y,w,h);};

  fill(end?'#b6b0a5':STONE,x,top,width,homes);
  // Continuous pilasters and substantial stone jambs frame separate windows.
  if(glazed){
    const widthPerBay=width/bays;
    const jamb=Math.min(widthPerBay*.13,south?2.4:3.6);
    for(let story=0;story<floors;story++){
      const y=top+story*floor;
      fill(story%4===0?'#bd9471':'#a7a9a5',x,y+floor-1.7,width,1.7);
      for(let bay=0;bay<bays;bay++){
        const left=x+bay*widthPerBay;
        const glass=ctx.createLinearGradient(0,y+3,0,y+floor*.77);
        glass.addColorStop(0,'#647995');
        glass.addColorStop(.35,'#8095ae');
        glass.addColorStop(1,'#536888');
        fill(end?'#e1dacf':'#e6ded3',left,y,1.3,floor);
        fill(SPANDREL,left+jamb,y+floor*.10,widthPerBay-jamb*2,floor*.78);
        fill(glass,left+jamb+1,y+floor*.12,widthPerBay-jamb*2-2,floor*.66);
        fill('#43525d',left+widthPerBay*.5,y+floor*.12,1.05,floor*.66);
      }
    }
    if(south||end){
      fill(BRONZE,x,top,Math.min(3.2,width*.12),homes);
      fill('#ae8969',x+1.2,top,.9,homes);
      fill('#e8dfce',x+width-2.2,top,1.4,homes);
    }
  }else if(length>1.2){
    fill('#b8b1a5',x,top,width,homes);
    fill('#90897d',x+width*.6,top,.8,homes);
    fill('#d8cfc0',x+width*.6+.8,top,1,homes);
    for(let y=top+floor;y<bottom;y+=floor)fill('#a8a093',x,y,width,.75);
  }

  fill('#9d8167',x,top,width,2);
  fill('#e2dcca',x,top,width,.8);
  fill('#ada395',x,bottom,width,base);
  if(glazed){
    const step=width/bays;
    for(let bay=0;bay<bays;bay++){
      const left=x+bay*step;
      fill(SPANDREL,left+2,bottom+base*.12,step-4,base*.79);
      fill('#707777',left+3,bottom+base*.15,step-6,base*.72);
      fill('#b39779',left+step*.49,bottom+base*.15,1,base*.72);
    }
  }
  fill('#c6a886',x,bottom,width,base*.10);
}

export function makeFacade(building,anisotropy) {
  const pad=3,floor=30;
  const firstStory=building.firstResidential-building.baseFloor;
  const homes=building.floors-building.firstResidential+1;
  const base=firstStory*floor,rows=(homes+firstStory)*floor;
  const walls=wallLayout(building);
  const edges=new Map();
  const key=(x,z)=>`${x},${z}`;
  let cursor=0;
  const strips=walls.map((wall,i)=>{
    const a=building.footprint[i],b=building.footprint[(i+1)%walls.length];
    const width=Math.max(4,Math.ceil(wall.length*12));
    const start=cursor+pad;
    cursor+=width+2*pad;
    edges.set(`${key(...a)}|${key(...b)}`,[start,start+width]);
    edges.set(`${key(...b)}|${key(...a)}`,[start+width,start]);
    return {wall,start,width};
  });

  const canvas=document.createElement('canvas');
  canvas.width=THREE.MathUtils.ceilPowerOfTwo(cursor);
  canvas.height=THREE.MathUtils.ceilPowerOfTwo(rows+2*pad);
  const ctx=canvas.getContext('2d');
  ctx.fillStyle=STONE;
  ctx.fillRect(0,0,canvas.width,canvas.height);
  for(const {wall,start,width} of strips)paintWall(ctx,start,width,pad,floor,base,homes,wall);
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.anisotropy=anisotropy;
  const upper=1-(pad+.5)/canvas.height,lower=1-(pad+rows-.5)/canvas.height;
  const uvGenerator={
    generateTopUV:()=>[new THREE.Vector2(),new THREE.Vector2(),new THREE.Vector2()],
    generateSideWallUV(_geometry,vertices,a,b){
      const from=key(vertices[3*a],vertices[3*a+1]),to=key(vertices[3*b],vertices[3*b+1]);
      const [x0,x1]=edges.get(`${from}|${to}`);
      const inset=x0<x1?.5:-.5;
      const u0=(x0+inset)/canvas.width,u1=(x1-inset)/canvas.width;
      return [new THREE.Vector2(u0,upper),new THREE.Vector2(u1,upper),
        new THREE.Vector2(u1,lower),new THREE.Vector2(u0,lower)];
    },
  };
  return {texture,uvGenerator,walls};
}

function addInstances(parent,placements,color,roughness) {
  if(!placements.length)return;
  const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),
    new THREE.MeshStandardMaterial({color,roughness}),placements.length);
  const part=new THREE.Object3D();
  placements.forEach(([x,y,z,w,h,d,angle=0],i)=>{
    part.position.set(x,y,z);
    part.rotation.y=angle;
    part.scale.set(w,h,d);
    part.updateMatrix();
    mesh.setMatrixAt(i,part.matrix);
  });
  mesh.receiveShadow=true;
  parent.add(mesh);
}

function eave(parent,x,y,z,w,d,rise,stone,soffit) {
  const shape=new THREE.Shape();
  const l=-w/2,r=w/2,b=-d/2,t=d/2,c=Math.min(.85,w/4,d/4);
  shape.moveTo(l+c,b);
  shape.lineTo(r-c,b);shape.quadraticCurveTo(r,b,r,b+c);
  shape.lineTo(r,t-c);shape.quadraticCurveTo(r,t,r-c,t);
  shape.lineTo(l+c,t);shape.quadraticCurveTo(l,t,l,t-c);
  shape.lineTo(l,b+c);shape.quadraticCurveTo(l,b,l+c,b);
  const mesh=new THREE.Mesh(new THREE.ExtrudeGeometry(shape,{
    depth:rise,bevelEnabled:true,bevelThickness:.11,bevelSize:.12,bevelSegments:2,curveSegments:5,
  }),[stone,soffit]);
  mesh.rotation.x=Math.PI/2;
  mesh.position.set(x,y,z);
  mesh.receiveShadow=true;
  parent.add(mesh);
}

export function makeFacadeDetails(building,walls,bottom,roofY,scale) {
  const group=new THREE.Group();
  group.position.set(building.x,bottom,building.z);
  group.rotation.y=building.rotation;
  const slab=[],rails=[],frames=[],trim=[],louvers=[];
  const floorHeight=building.floorHeight*scale;
  const first=building.firstResidential-building.baseFloor;
  const floorCount=building.floors-building.baseFloor+1;
  const height=roofY-bottom;
  for(const wall of walls){
    const {x,z,dx,dz,length,normal,south,north,end,bays}=wall;
    if(length<2.8||!(south||north||end))continue;
    const yRotation=-Math.atan2(dz,dx);
    const widthPerBay=length/bays;
    const continuous=south&&length>=5.3;
    for(let story=first;story<floorCount;story++) {
      const floorY=story*floorHeight;
      if(north)continue;
      const count=continuous?1:bays;
      for(let bay=0;bay<count;bay++){
        const u=(bay+.5)/count;
        const projection=continuous?.82:.58;
        const width=continuous?length-.36:widthPerBay*.75;
        const place=(list,y,offset,w,h,d)=>{
          list.push([x+dx*u+normal[0]*offset,y,z+dz*u+normal[1]*offset,w,h,d,yRotation]);
        };
        place(slab,floorY+.12,projection*.48,width,.25,projection+.13);
        place(trim,floorY-.055,projection*.76,width-.12,.10,projection*.43);
        place(rails,floorY+.50,projection*.93,width-.12,.56,.07);
        for(const sign of [-1,1]){
          const edgeU=u+sign*(width-.16)/(2*length);
          rails.push([x+dx*edgeU+normal[0]*projection*.50,floorY+.59,
            z+dz*edgeU+normal[1]*projection*.50,.07,.70,projection*.82,yRotation]);
        }
      }
    }
    if(south&&length>4.8){
      const y=(height+first*floorHeight)/2;
      for(const u of [.025,.975]){
        frames.push([x+dx*u+normal[0]*.15,y,z+dz*u+normal[1]*.15,
          .31,height-first*floorHeight,.35,yRotation]);
      }
    }
  }

  const stone=new THREE.MeshStandardMaterial({color:'#d0ae8d',roughness:.65});
  const soffit=new THREE.MeshStandardMaterial({color:SOFFIT,roughness:.64});
  const b=building.localBounds;
  const count=building.units.length>2?2:1;
  const bayWidth=building.w/count;
  const crownHeight=(building.floors>20?2.15:1.65)*scale;
  const z=(b.minZ+b.maxZ)/2+.75;
  for(let i=0;i<count;i++){
    const x=b.minX+bayWidth*(i+.5);
    const roofWidth=bayWidth*.89,roofDepth=b.d*.56;
    const broadY=height+crownHeight*.28;
    const highY=height+crownHeight*.90;
    slab.push([x,(height+broadY)/2,z,roofWidth*.92,broadY-height,roofDepth*.89]);
    eave(group,x,broadY,z,roofWidth,roofDepth,.32,stone,soffit);
    eave(group,x,broadY-.38,z,roofWidth-.26,roofDepth-.26,.29,soffit,soffit);
    const screenWidth=roofWidth*.67,screenDepth=roofDepth*.62;
    frames.push([x,(broadY+highY)/2,z,screenWidth,highY-broadY,screenDepth]);
    eave(group,x,highY,z,screenWidth+1.58,screenDepth+1.78,.37,stone,soffit);
    eave(group,x,highY-.42,z,screenWidth+1.20,screenDepth+1.42,.32,soffit,soffit);
    const screenFront=z+screenDepth/2+.038;
    for(let slat=1;slat<=9;slat++){
      const y=THREE.MathUtils.lerp(broadY,highY,(slat+.6)/11);
      louvers.push([x,y,screenFront,screenWidth-.39,.086,.095]);
      louvers.push([x,y,z-screenDepth/2-.038,screenWidth-.39,.086,.095]);
    }
    for(const u of [-.5,-.17,.17,.5]){
      slab.push([x+u*screenWidth,(broadY+highY)/2,screenFront,
        .22,highY-broadY,.19]);
    }
    for(const sign of [-1,1]){
      const colX=x+sign*roofWidth*.46;
      const colY=(height+first*floorHeight)/2;
      frames.push([colX,colY,z+roofDepth*.48,.40,height-first*floorHeight,.35]);
    }
  }
  addInstances(group,slab,'#d9d2c5',.72);
  addInstances(group,trim,SOFFIT,.66);
  addInstances(group,rails,RAIL,.28);
  addInstances(group,frames,BRONZE,.63);
  addInstances(group,louvers,'#526378',.68);
  return group;
}

export function makeShopFacade() {
  const canvas=document.createElement('canvas');
  canvas.width=128;canvas.height=128;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle=STONE;
  ctx.fillRect(0,0,128,128);
  const glass=ctx.createLinearGradient(0,18,0,116);
  glass.addColorStop(0,'#3f505b');
  glass.addColorStop(.57,'#776356');
  glass.addColorStop(1,'#a7805b');
  ctx.fillStyle=glass;
  ctx.fillRect(12,16,104,107);
  for(const x of [12,63,113]){
    ctx.fillStyle='#a78767';
    ctx.fillRect(x,16,3,107);
  }
  ctx.fillStyle=BRONZE;
  ctx.fillRect(0,10,128,10);
  ctx.fillStyle='#dbcebb';
  ctx.fillRect(0,6,128,5);
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.wrapS=THREE.RepeatWrapping;
  const uvGenerator={
    generateTopUV:()=>[new THREE.Vector2(),new THREE.Vector2(),new THREE.Vector2()],
    generateSideWallUV(_geometry,vertices,a,b){
      const span=Math.hypot(vertices[3*b]-vertices[3*a],vertices[3*b+1]-vertices[3*a+1]);
      const bays=Math.max(1,Math.round(span/3));
      return [new THREE.Vector2(0,1),new THREE.Vector2(bays,1),
        new THREE.Vector2(bays,0),new THREE.Vector2(0,0)];
    },
  };
  return {texture,uvGenerator};
}
