function f(x) {
  return x.y.z;
}
setTimeout(() => f({}), 5);
