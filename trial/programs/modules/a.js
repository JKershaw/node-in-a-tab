import { b, seesA } from './b.js';
export let count = 1;
export function inc() { count++; }
export default function hello() { return 'default ' + b; }
export const later = () => seesA();
export const readB = () => b;
