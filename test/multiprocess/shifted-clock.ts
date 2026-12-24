// Loaded before a process's own code, with `--import`, so it runs on a clock `SHIFT_MS` ahead of this
// machine's, as on a machine whose clock is out. cluster/ has nothing in it to do this.
Object.defineProperty(performance, 'timeOrigin', {
  value: performance.timeOrigin + Number(process.env['SHIFT_MS']),
});
