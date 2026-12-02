import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { PROJECT } from './src/plan-data.js';
const bundle=await build({entryPoints:['src/app.js'],bundle:true,write:false,format:'iife',minify:true,target:['es2020'],legalComments:'none'});
let html=await readFile('src/index.html','utf8');
const css=(await Promise.all(['src/style.css','src/mobile.css','src/project-theme.css'].map(file=>readFile(file,'utf8')))).join('\n');
html=html.replace('/* INJECT_CSS */',()=>css).replace('/* INJECT_JS */',()=>bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script'));
const threeLicense=await readFile('THIRD-PARTY-NOTICES.txt','utf8');
html=html.replace('<head>',()=>`<head>\n<!-- Three.js and OrbitControls\n${threeLicense.trim()}\n-->`);
for (const [id, file] of Object.entries({planTexture: PROJECT.referenceImage, ...PROJECT.gallery})) {
  const mime = { '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp' }[extname(file).toLowerCase()];
  if (!mime) throw new Error('图像支持 PNG、JPEG 或 WebP');
  const image = await readFile(file);
  html = html.replace(`id="${id}"`, `id="${id}" src="data:${mime};base64,${image.toString('base64')}"`);
}
const publishDirectory = new URL('../netlify-deploy/', import.meta.url);
await mkdir(publishDirectory, { recursive: true });
await Promise.all([
  writeFile(new URL('../左海江湾道_日照分析.html', import.meta.url), html),
  writeFile(new URL('index.html', publishDirectory), html),
]);
console.log(`Built offline HTML and Netlify index.html (${(Buffer.byteLength(html)/1024/1024).toFixed(2)} MB each)`);
