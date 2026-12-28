// 폰 안에서만 도는 글자 인식. 필요한 파일은 모두 vendor/에 있다.
import Tesseract from '../vendor/tesseract.esm.min.js';
const at = (f) => new URL('../vendor/' + f, import.meta.url).href;
let worker;

const getWorker = () => (worker ??= Tesseract.createWorker('eng', 1, {
  workerPath: at('worker.min.js'), corePath: at('tesseract-core-simd-lstm.wasm.js'),
  langPath: at('').replace(/\/$/, ''), workerBlobURL: false, gzip: true,
}).then(async (w) => {
  // 4: 크기가 다른 글자가 섞인 한 단 문서
  await w.setParameters({ tessedit_pageseg_mode: '4', preserve_interword_spaces: '1', user_defined_dpi: '300' });
  return w;
}).catch((e) => { worker = null; throw e; }));

export async function readText(blob) {
  const w = await getWorker();
  return (await w.recognize(blob)).data.text;
}
