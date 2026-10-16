const identity = run => run?.operational_session_id || run?.orchestration_id;

export function chooseRunSelection(runs, selectedRun, followLatest, newlyStartedRun) {
  const latest = identity(runs[0]);
  if (!latest) return undefined;

  const selectedStillExists = Boolean(selectedRun)
    && runs.some(run => identity(run) === selectedRun);
  if (!selectedStillExists) return latest;
  if (followLatest && newlyStartedRun && newlyStartedRun !== selectedRun) {
    return identity(runs.find(run => identity(run) === newlyStartedRun)) || selectedRun;
  }
  return selectedRun;
}

export function isLatestSelection(runs, selectedRun) {
  const latest = identity(runs[0]);
  return Boolean(latest) && selectedRun === latest;
}

export function runIdentity(run) {
  return identity(run);
}
