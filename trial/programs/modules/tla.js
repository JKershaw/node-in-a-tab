import './s1.js';
const v = await new Promise(r => setTimeout(r, 5, 'waited'));
export { v };
export default class {}
