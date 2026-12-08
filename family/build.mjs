import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { dirname,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Run with the directory holding the public app and a path for the single Worker module.
const here=dirname(fileURLToPath(import.meta.url));
const [appRoot,destination]=process.argv.slice(2);
if (!appRoot||!destination) throw Error('Expected the app directory and output filename.');
const read=path=>readFile(resolve(appRoot,path),'utf8');
const files={
  html:await read('index.html'),
  client:(await readFile(resolve(here,'access-client.js'),'utf8'))+'\n'+(await readFile(resolve(here,'helper-alerts.js'),'utf8'))+'\n'+(await readFile(resolve(here,'client.js'),'utf8')),
  notifications:await readFile(resolve(here,'notifications-sw.js'),'utf8'),
  manifest:await read('manifest.webmanifest'),
  icons:{}
};
for (const name of ['notebook-192.png','notebook-512.png','notebook-maskable.png','notebook-touch.png']) {
  files.icons['/icons/'+name]=(await readFile(resolve(appRoot,'icons',name))).toString('base64');
}
const access=await readFile(resolve(here,'access.mjs'),'utf8');
const api=await readFile(resolve(here,'worker.mjs'),'utf8');
const push=await readFile(resolve(here,'push.mjs'),'utf8');
const entry=await readFile(resolve(here,'entry.mjs'),'utf8');
await mkdir(dirname(resolve(destination)),{recursive:true});
await writeFile(resolve(destination),'const bundle='+JSON.stringify(files)+';\n'+push+'\n'+access+'\n'+api+'\n'+entry);
