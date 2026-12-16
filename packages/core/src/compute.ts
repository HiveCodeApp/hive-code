import type { ComputeChoice, ComputeAssignment } from '../../contracts/src/compute.ts';

// Never inject a device label, machine name, peer report, or previous prompt.
// Runtime support depends on the project, environment and tool, even on a
// matching adapter. These are instructions for the CLI, not an OS sandbox.
export function computeContext(assignment: ComputeAssignment, choice?: ComputeChoice) {
  const { intent, use } = assignment;
  const constraint = intent.backend === 'any' ? '' : ' Check ' + intent.backend.toUpperCase() + ' support.';
  const memory = intent.minVramBytes
    ? ' Check for at least ' +
      (intent.minVramBytes / 1024 ** 3).toFixed(2) +
      ' GiB available on a single device.'
    : '';
  const directive =
    use === 'gpu'
      ? 'Hive reserved the local GPU slot. Verify the device, runtime and available memory before running accelerated work.' +
        constraint +
        memory +
        (intent.demand === 'require-gpu'
          ? ' If the required acceleration is unavailable, explain the blocker rather than substituting a CPU run.'
          : ' Use CPU if acceleration is unsuitable and the task permits it.')
      : choice === 'cpu'
        ? 'The user selected CPU execution. Flag any incompatible requirements before running.'
        : 'Hive assigned CPU capacity. If the task actually requires a GPU, flag that requirement before launching a GPU job.';
  return (
    '[Hive task hardware] ' +
    directive +
    (assignment.projectRuntime
      ? ' The project PyTorch check used the interpreter in the HIVE_PROJECT_PYTHON environment variable. Use that exact interpreter with the current checkout. Verify the actual device and calculation. If it is unavailable or incompatible, stop and report the blocker. Do not modify the shared environment.'
      : intent.environmentPinned || intent.torch
        ? ' Confirm the requested Python environment and dependencies in the project. The host check cannot verify an isolated interpreter.'
        : '') +
    ' Check the actual command and project configuration before resource-intensive steps. This applies to local execution only.\n\n'
  );
}
