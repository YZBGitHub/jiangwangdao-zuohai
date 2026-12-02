/**
 * 示意体块的几何直射日照计算。
 * +x 东，+z 南，+y 上；米。时间均为当地真太阳时。
 * 赤纬采用 NOAA General Solar Position Calculations 的级数近似：
 * https://www.gml.noaa.gov/grad/solcalc/solareqns.PDF
 * 不计算天气、玻璃透射、窗洞、阳台、树冠、地形或室内进深。
 */
import { PROJECT, PLAN_ORIGIN, PLAN_NORTH_DEG, PLAN_BOUNDARY, PLAN_TOWERS, PLAN_PODIUMS } from './plan-data.js';
import { polygonArea, signedArea, polygonBounds, polygonCentroid, makePrism, facadeWall, rayBoxDistance } from './geometry.js';
export { polygonArea, rayBoxDistance, rayPrismDistance, pointInPolygon } from './geometry.js';
export const LATITUDE = PROJECT.latitude;
export const GROUND_HEIGHT = PROJECT.groundHeight;
export const DEFAULT_YEAR = new Date().getFullYear();
export const STEP_HOURS = 5 / 60;

const { calibration } = PROJECT;
if (!['area','scale'].includes(calibration.method)) throw new RangeError('平面比例方法应为 area 或 scale');
export const PLAN_SCALE = calibration.method === 'area' ? Math.sqrt(calibration.area / polygonArea(PLAN_BOUNDARY)) : calibration.metresPerPixel;
if (!(Number.isFinite(PLAN_SCALE) && PLAN_SCALE > 0)) throw new RangeError('缺少有效的平面比例');
if (!(Number.isFinite(LATITUDE) && Math.abs(LATITUDE) <= 90)) throw new RangeError('缺少有效的太阳计算纬度');
export const PLAN_ANGLE = PLAN_NORTH_DEG * Math.PI / 180;
const cosNorth = Math.cos(PLAN_ANGLE), sinNorth = Math.sin(PLAN_ANGLE);
export function planToWorld([x,z]) {
  const dx = x - PLAN_ORIGIN[0], dz = z - PLAN_ORIGIN[1];
  return [(cosNorth * dx + sinNorth * dz) * PLAN_SCALE, (-sinNorth * dx + cosNorth * dz) * PLAN_SCALE];
}
export function worldToPlan([x,z]) {
  return [(cosNorth * x - sinNorth * z) / PLAN_SCALE + PLAN_ORIGIN[0], (sinNorth * x + cosNorth * z) / PLAN_SCALE + PLAN_ORIGIN[1]];
}
export const PLAN_BOUNDARY_WORLD = PLAN_BOUNDARY.map(planToWorld);
export const PLOT_AREA = polygonArea(PLAN_BOUNDARY_WORLD);

export const BUILDINGS = PLAN_TOWERS.map(trace => {
  const ordered = signedArea(trace.polygon) < 0 ? [...trace.polygon].reverse() : trace.polygon;
  const footprint=ordered.map(planToWorld),[x,z]=polygonCentroid(footprint);
  const rotation=(trace.rotationDeg??0)*Math.PI/180 + PLAN_ANGLE;
  const cos=Math.cos(rotation),sin=Math.sin(rotation);
  const localFootprint=footprint.map(([px,pz])=>{const dx=px-x,dz=pz-z;return [cos*dx-sin*dz,sin*dx+cos*dz];});
  const localBounds=polygonBounds(localFootprint);
  return {...trace,units:trace.units?.length ? [...trace.units] : ['代表单元'],x,z,
    w:localBounds.w,d:localBounds.d,rotation,footprint,localFootprint,localBounds,
    pixelFootprint:ordered};
});

export const PODIUMS = PLAN_PODIUMS.map(trace => {
  const footprint=trace.polygon.map(planToWorld),[x,z]=polygonCentroid(footprint),bounds=polygonBounds(footprint);
  return {...trace,no:trace.id,name:trace.name??trace.id,footprint,x,z,w:bounds.w,d:bounds.d,
    holes:(trace.holes??[]).map(hole=>hole.map(planToWorld)),
    bottom:trace.bottom??GROUND_HEIGHT,height:trace.height,pixelFootprint:trace.polygon};
});

const RAD = Math.PI / 180;
const LAT = LATITUDE * RAD;
const SIN_LAT = Math.sin(LAT);
const COS_LAT = Math.cos(LAT);
const blockersCache = new Map();
const sunCache = new Map();
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function daysInYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 366 : 365;
}

export function dateToDay(iso) {
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) throw new RangeError('无效的日期');
  return Math.round((date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400000) + 1;
}

export function dayToDate(year, day) {
  const validDay = clamp(Math.round(day), 1, daysInYear(year));
  return new Date(Date.UTC(year, 0, validDay)).toISOString().slice(0, 10);
}

export function getHeight(building, scale = 1) {
  return (building.floors - building.baseFloor + 1) * building.floorHeight * scale;
}

export const getBottom = building => GROUND_HEIGHT + building.base;

export function getFloorY(building, floor, scale = 1, windowHeight = 1.5) {
  const f = clamp(Math.round(floor), building.firstResidential, building.floors);
  return getBottom(building) + (f - building.baseFloor) * building.floorHeight * scale + windowHeight;
}

/** No clock/longitude correction: hour is already true solar time. */
export function getSun(day, hour, year = DEFAULT_YEAR) {
  const gamma = (2 * Math.PI / daysInYear(year)) * (day - 1 + (hour - 12) / 24);
  const decl = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma)
    - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma)
    - 0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);
  const ha = (hour - 12) * 15 * RAD;
  const sinD = Math.sin(decl), cosD = Math.cos(decl);
  // East, Up, South components remain well conditioned near the zenith.
  const x = -cosD * Math.sin(ha);
  const y = SIN_LAT * sinD + COS_LAT * cosD * Math.cos(ha);
  const z = SIN_LAT * cosD * Math.cos(ha) - COS_LAT * sinD;
  const alt = Math.asin(clamp(y, -1, 1));
  const az = (Math.atan2(x, -z) + 2 * Math.PI) % (2 * Math.PI);
  return {
    alt, az, altDeg: alt / RAD, azDeg: az / RAD,
    dir: { x, y, z }, daylight: alt > 0,
    shadowFactor: alt > 0 ? 1 / Math.tan(alt) : null,
  };
}

/** Trees/landscaping are decorative and never participate in this simplified calculation. */
export function getBlockers(scale = 1) {
  const key = scale;
  if (blockersCache.has(key)) return blockersCache.get(key);
  const all = BUILDINGS.map(b => makePrism({no:b.no,name:b.no,footprint:b.footprint,height:getHeight(b,scale),bottom:getBottom(b),kind:'residential'}));
  for(const podium of PODIUMS)all.push(makePrism({...podium,kind:'podium'}));
  // Bound memory while users move a continuous scale slider.
  if (blockersCache.size > 30) blockersCache.clear();
  blockersCache.set(key, all);
  return all;
}

export function samplePoint(building, floor, unit = 0, facade = 'S', scale = 1, windowHeight = 1.5) {
  return sampleFrame(building,floor,unit,facade,scale,windowHeight).point;
}

export function sampleFrame(building,floor,unit=0,facade='S',scale=1,windowHeight=1.5){
  const wall=facadeWall(building.localFootprint,facade,unit,building.units.length);
  const cos=Math.cos(building.rotation??0),sin=Math.sin(building.rotation??0);
  const normal={x:cos*wall.normal[0]+sin*wall.normal[1],y:0,z:-sin*wall.normal[0]+cos*wall.normal[1]};
  const x=building.x+cos*wall.point[0]+sin*wall.point[1],z=building.z-sin*wall.point[0]+cos*wall.point[1];
  return {
    point:{x:x+normal.x*.3,y:getFloorY(building,floor,scale,windowHeight),z:z+normal.z*.3},
    normal,wallPoint:{x,y:getFloorY(building,floor,scale,windowHeight),z},
  };
}

function prepared(building, floor, unit, facade, options) {
  const scale = options.scale ?? 1;
  const frame=sampleFrame(building,floor,unit,facade,scale,options.windowHeight??1.5);
  return {
    ...frame,
    // Keep the selected tower: a concave wing can shade another exterior face.
    // The sample starts 0.3m outside its actual wall, avoiding an interior origin.
    blockers: options.blockers??getBlockers(scale),
  };
}

function checkPrepared(ctx, sun) {
  if (!sun.daylight) return { lit: false, reason: 'night', blocker: null, distance: null };
  if (sun.dir.x * ctx.normal.x + sun.dir.z * ctx.normal.z <= 1e-9) return { lit: false, reason: 'backface', blocker: null, distance: null };
  let nearest = Infinity, name = null;
  for (const box of ctx.blockers) {
    const dist = rayBoxDistance(ctx.point, sun.dir, box);
    if (dist !== null && dist < nearest) { nearest = dist; name = box.name; }
  }
  return name === null ? { lit: true, reason: 'sun', blocker: null, distance: null }
    : { lit: false, reason: 'blocked', blocker: name, distance: nearest };
}

export function probe(building, floor, unit, facade, day, hour, options = {}) {
  const ctx = prepared(building, floor, unit, facade, options);
  const sun = getSun(day, hour, options.year ?? DEFAULT_YEAR);
  return { ...checkPrepared(ctx, sun), point: ctx.point, sun };
}

function timeBand(options) {
  const start = clamp(Number(options.start ?? 5), 0, 24);
  const end = clamp(Number(options.end ?? 19), start, 24);
  return { start, end, count: Math.ceil((end - start) / STEP_HOURS - 1e-9) };
}

function sunSamples(day, year, band) {
  const key = `${year}:${day}:${band.start}:${band.end}`;
  if (sunCache.has(key)) return sunCache.get(key);
  const arr = Array.from({ length: band.count }, (_, i) => {
    const start = band.start + i * STEP_HOURS;
    const end = Math.min(start + STEP_HOURS, band.end);
    return { start, end, hour: (start + end) / 2, sun: getSun(day, (start + end) / 2, year) };
  });
  // Cache a full year's common 5min samples for repeated floor comparisons.
  if (sunCache.size > 1100) sunCache.clear();
  sunCache.set(key, arr);
  return arr;
}

export function daily(building, floor, unit, facade, day, options = {}) {
  const ctx = prepared(building, floor, unit, facade, options);
  const band = timeBand(options);
  let hours = 0, daylightHours = 0, interval = null;
  const samples = [], intervals = [];
  for (const sample of sunSamples(day, options.year ?? DEFAULT_YEAR, band)) {
    const result = checkPrepared(ctx, sample.sun);
    const duration = sample.end - sample.start;
    if (sample.sun.daylight) daylightHours += duration;
    if (result.lit) {
      hours += duration;
      if (interval === null) interval = [sample.start, sample.end];
      else interval[1] = sample.end;
    } else if (interval !== null) { intervals.push(interval); interval = null; }
    samples.push({ hour: sample.hour, start: sample.start, end: sample.end, lit: result.lit, reason: result.reason });
  }
  if (interval !== null) intervals.push(interval);
  return { hours: Math.min(band.end - band.start, Math.round(hours * 1e10) / 1e10), intervals, samples, daylightHours: Math.min(band.end - band.start, Math.round(daylightHours * 1e10) / 1e10) };
}

export function annual(building, floor, unit, facade, options = {}) {
  const year = options.year ?? DEFAULT_YEAR;
  const ctx = prepared(building, floor, unit, facade, options);
  const band = timeBand(options);
  return Array.from({ length: daysInYear(year) }, (_, index) => {
    let hours = 0;
    for (const sample of sunSamples(index + 1, year, band)) {
      if (checkPrepared(ctx, sample.sun).lit) hours += sample.end - sample.start;
    }
    return { day: index + 1, hours: Math.min(band.end - band.start, Math.round(hours * 1e10) / 1e10) };
  });
}

/** One midpoint per heatmap cell; daily/annual totals above always retain 5min integration. */
export function heatSamples(building, floor, unit, facade, options = {}) {
  const year = options.year ?? DEFAULT_YEAR;
  const start = options.start ?? 5, end = options.end ?? 19, step = options.step ?? 0.25;
  const ctx = prepared(building, floor, unit, facade, options);
  const count = Math.ceil((end - start) / step);
  return Array.from({ length: daysInYear(year) }, (_, index) => ({
    day: index + 1,
    samples: Array.from({ length: count }, (_, t) => {
      const hour = start + (t + 0.5) * step;
      const sun = getSun(index + 1, hour, year);
      const result = checkPrepared(ctx, sun);
      return { hour, lit: result.lit, reason: result.reason };
    }),
  }));
}
