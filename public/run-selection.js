export function chooseRunSelection(runs, selectedRun, followLatest) {
  const latest = runs[0]?.orchestration_id;
  if (!latest) return undefined;

  const selectedStillExists = Boolean(selectedRun) && runs.some(run => run.orchestration_id === selectedRun);
  if (followLatest || !selectedStillExists) return latest;
  return selectedRun;
}

export function isLatestSelection(runs, selectedRun) {
  const latest = runs[0]?.orchestration_id;
  return Boolean(latest) && selectedRun === latest;
}
