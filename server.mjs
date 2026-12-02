import http from 'node:http';
import { readFile } from 'node:fs/promises';

const output=new URL('../左海江湾道_日照分析.html',import.meta.url);
http.createServer(async(req,res)=>{
  if(req.url!=='/'){res.writeHead(404).end();return;}
  try{
    const html=await readFile(output);
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html);
  }catch{
    res.writeHead(404).end('Run npm run build first.');
  }
}).listen(4173,'127.0.0.1',()=>console.log('Local: http://127.0.0.1:4173'));
