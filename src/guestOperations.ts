// A cancelled caller can leave vm.snapshot() running. New commands must wait for
// the actual capture, and each capture must drain commands already dispatched.
export function guestOperations() {
  let ready = Promise.resolve();
  const commands = new Set<Promise<unknown>>();

  function command<T>(start: () => Promise<T>) {
    const task = ready.then(start);
    commands.add(task);
    return task.finally(() => commands.delete(task));
  }

  function capture<T>(start: () => Promise<T>) {
    const task = Promise.allSettled([ready, ...commands]).then(start);
    ready = task.then(() => {}, () => {});
    return task;
  }

  return { command, capture };
}
