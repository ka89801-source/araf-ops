const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
for (const file of ['index.html','home.html','vercel.json','araf-ops-src/build.py','api/ops/[route].js']) {
  test(file+' has no checker, timers, hooks or HTTP dispatch',()=>{
    assert.doesNotMatch(fs.readFileSync(path.join(root,file),'utf8'),/legalRefresh|legalWake|lexAuto|lexSection|lexBadge|lexPanel|lexLive|ops_v2_legal_|\bLEGAL\b|automatic-legal|legal-(check|wake|worker)|lex\.js|الفاحص القانوني|api\/free-ask/);
  });
}
for(const file of ['api/legal-check.js','api/legal-wake.js','api/legal-worker.js','server/automatic-legal.js','araf-ops-src/automatic-legal.js','araf-ops-src/lex.js']){
  test(file+' removed',()=>assert.equal(fs.existsSync(path.join(root,file)),false));
}
