import base from './vitest.browser.config.js';
export default {...base,test:{...base.test,include:['phase11-preview.test.ts'],testTimeout:650000}};
