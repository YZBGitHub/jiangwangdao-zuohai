/** Shared polygon geometry. Points are [x,z], with x east and z south. */
export function signedArea(polygon) {
  let sum = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) sum += polygon[j][0] * polygon[i][1] - polygon[i][0] * polygon[j][1];
  return sum / 2;
}

export const polygonArea = polygon => Math.abs(signedArea(polygon));

export function polygonBounds(polygon) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x,z] of polygon) { minX = Math.min(minX,x); maxX = Math.max(maxX,x); minZ = Math.min(minZ,z); maxZ = Math.max(maxZ,z); }
  return { minX, maxX, minZ, maxZ, w: maxX-minX, d: maxZ-minZ };
}

export function polygonCentroid(polygon) {
  let x = 0, z = 0, total = 0;
  for (let i=0,j=polygon.length-1;i<polygon.length;j=i++) {
    const [ax,az]=polygon[j], [bx,bz]=polygon[i], cross=ax*bz-bx*az;
    x+=(ax+bx)*cross; z+=(az+bz)*cross; total+=cross;
  }
  if(Math.abs(total)<1e-10){const b=polygonBounds(polygon);return [(b.minX+b.maxX)/2,(b.minZ+b.maxZ)/2];}
  return [x/(3*total),z/(3*total)];
}

/** Polygon edges count as inside; tolerance is in world metres. */
export function pointInPolygon(x,z,polygon,epsilon=1e-8) {
  let inside=false;
  for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
    const [ax,az]=polygon[j],[bx,bz]=polygon[i],dx=bx-ax,dz=bz-az;
    const cross=(x-ax)*dz-(z-az)*dx;
    if(Math.abs(cross)<=epsilon*Math.max(1,Math.hypot(dx,dz)) && x>=Math.min(ax,bx)-epsilon && x<=Math.max(ax,bx)+epsilon && z>=Math.min(az,bz)-epsilon && z<=Math.max(az,bz)+epsilon)return true;
    if((az>z)!==(bz>z) && x<(bx-ax)*(z-az)/(bz-az)+ax)inside=!inside;
  }
  return inside;
}

export function makePrism({no,id=no,name=no,footprint,holes=[],bottom=0,height,...rest}){
  const b=polygonBounds(footprint);
  return { ...rest,no,id,name,footprint,holes,bottom,height,h:height,x:(b.minX+b.maxX)/2,z:(b.minZ+b.maxZ)/2,w:b.w,d:b.d,
    min:{x:b.minX,y:bottom,z:b.minZ},max:{x:b.maxX,y:bottom+height,z:b.maxZ} };
}

function boxInterval(point,dir,box){
  let near=0,far=Infinity;
  for(const axis of ['x','y','z']){
    if(Math.abs(dir[axis])<1e-12){if(point[axis]<box.min[axis]-1e-9||point[axis]>box.max[axis]+1e-9)return null;}
    else {
      let a=(box.min[axis]-point[axis])/dir[axis],b=(box.max[axis]-point[axis])/dir[axis];
      if(a>b)[a,b]=[b,a];near=Math.max(near,a);far=Math.min(far,b);if(far<near-1e-9)return null;
    }
  }
  return far>=0?[near,far]:null;
}

/** Exact ray against a simple, possibly concave, vertically extruded polygon. */
export function rayPrismDistance(point,dir,prism){
  const band=boxInterval(point,dir,prism);if(!band)return null;
  const [near,far]=band,{footprint,holes=[]}=prism;
  const x=point.x+near*dir.x,z=point.z+near*dir.z;
  // This also resolves vertical rays and rays entering via the top/bottom cap.
  if(pointInPolygon(x,z,footprint)&&!holes.some(hole=>pointInPolygon(x,z,hole)))return Math.max(0,near);
  if(Math.abs(dir.x)+Math.abs(dir.z)<1e-12)return null;
  let hit=Infinity;
  for(const polygon of [footprint,...holes])for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
    const [ax,az]=polygon[j],[bx,bz]=polygon[i],ex=bx-ax,ez=bz-az;
    const den=dir.x*ez-dir.z*ex;
    if(Math.abs(den)<1e-12)continue;
    const qx=ax-point.x,qz=az-point.z;
    const t=(qx*ez-qz*ex)/den;
    if(t<near-1e-8||t>far+1e-8||t>=hit)continue;
    const u=(qx*dir.z-qz*dir.x)/den;
    if(u>=-1e-9&&u<=1+1e-9)hit=Math.max(0,t);
  }
  return hit===Infinity?null:hit;
}

/** Legacy box compatibility, including Three.js rotation.y OBBs. */
export function rayBoxDistance(point,dir,box){
  if(box.footprint)return rayPrismDistance(point,dir,box);
  if(box.rotation){
    const c=box.cos??Math.cos(box.rotation),s=box.sin??Math.sin(box.rotation),dx=point.x-box.x,dz=point.z-box.z;
    point={x:c*dx-s*dz,y:point.y,z:s*dx+c*dz};
    dir={x:c*dir.x-s*dir.z,y:dir.y,z:s*dir.x+c*dir.z};
    box={min:{x:-box.w/2,y:box.min.y,z:-box.d/2},max:{x:box.w/2,y:box.max.y,z:box.d/2}};
  }
  const band=boxInterval(point,dir,box);return band?band[0]:null;
}

/** Find an outer wall hit at a chosen local x (N/S) or z (E/W). */
export function facadeWall(polygon,facade,unit=0,unitCount=1){
  if(!['S','N','E','W'].includes(facade))throw new RangeError('朝向须为 S / E / N / W');
  const b=polygonBounds(polygon),isNS=facade==='S'||facade==='N';
  const fixedAxis=isNS?0:1,varyAxis=isNS?1:0,positive=facade==='S'||facade==='E';
  const unitIndex=Math.max(0,Math.min(unitCount-1,Math.round(unit)));
  let fixed=isNS?b.minX+(unitIndex+.5)*b.w/unitCount:(b.minZ+b.maxZ)/2;
  const orientation=Math.sign(signedArea(polygon))||1;
  function scan(target){
    let chosen=null;
    for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
      const a=polygon[j],c=polygon[i],delta=c[fixedAxis]-a[fixedAxis];
      if(Math.abs(delta)<1e-10)continue;
      const t=(target-a[fixedAxis])/delta;if(t<0||t>1)continue;
      const value=a[varyAxis]+t*(c[varyAxis]-a[varyAxis]);
      if(chosen&&(positive?value<=chosen.value:value>=chosen.value))continue;
      const dx=c[0]-a[0],dz=c[1]-a[1],len=Math.hypot(dx,dz);
      if(len<1e-10)continue;
      chosen={value,point:isNS?[target,value]:[value,target],normal:[orientation*dz/len,-orientation*dx/len]};
    }
    return chosen;
  }
  let wall=scan(fixed);
  if(!wall){
    // A strongly concave footprint may not cross the bounding-box center.
    const center=polygonCentroid(polygon);fixed=center[fixedAxis];wall=scan(fixed);
  }
  if(!wall)throw new RangeError('无法定位外墙代表点：轮廓无有效截面');
  return wall;
}
