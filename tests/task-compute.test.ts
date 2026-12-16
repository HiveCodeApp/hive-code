import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inferCompute, type ComputeIntent } from '../packages/worker/src/task-compute.ts';

const GIB = 1024 ** 3;

function expectIntent(prompt: string, expected: Partial<ComputeIntent>, previous?: ComputeIntent) {
  const actual = inferCompute(prompt, previous);
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(actual[key as keyof ComputeIntent], value, `${key} for: ${prompt}`);
  }
  return actual;
}

test('authoring, discussion and questions stay on the CPU', () => {
  for (const prompt of [
    'Refactor the auth middleware and commit the result',
    'Rebase this branch onto main and push it',
    'Design the GPU usage panel for the dashboard',
    'Explain how CUDA memory pinning works',
    'Add ROCm support to the device picker without running anything',
    'Add a button to run training from the settings page',
    'How do I train a model on CUDA?',
    'Should we require 24GB of VRAM for the render queue?',
    'Write the training script but do not run it yet',
    'Render the user list as a table',
    'Deploy to bare metal next week',
    '',
  ]) {
    expectIntent(prompt, { demand: 'cpu', backend: 'any', minVramBytes: 0, workload: 'general' });
  }
});

test('builds and tests run on the CPU even when they mention GPU features', () => {
  expectIntent('Run the unit tests for the CUDA settings page', { demand: 'cpu', workload: 'test' });
  expectIntent('Fix the lint errors, then build the app', { demand: 'cpu', workload: 'build' });
});

test('running a local heavy workload prefers a GPU', () => {
  expectIntent('Train the classifier on the local dataset for 10 epochs', {
    demand: 'prefer-gpu',
    backend: 'any',
    workload: 'ml',
  });
  expectIntent('Run inference locally with the fine-tuned checkpoint', {
    demand: 'prefer-gpu',
    workload: 'ml',
  });
  expectIntent('Can you train the model on this machine?', { demand: 'prefer-gpu', workload: 'ml' });
  expectIntent('Run the fluid simulation for 500 steps', { demand: 'prefer-gpu', workload: 'compute' });
  expectIntent('Render the scene at 4k with path tracing', { demand: 'prefer-gpu', workload: 'graphics' });
  expectIntent('Use the GPU to train the model', { demand: 'prefer-gpu', workload: 'ml' });
  expectIntent('Write a training script and then run the training', { demand: 'prefer-gpu', workload: 'ml' });
});

test('hard requirements need an explicit GPU-only, backend or VRAM constraint', () => {
  expectIntent('Run the simulation, GPU only', {
    demand: 'require-gpu',
    backend: 'any',
    workload: 'compute',
  });
  expectIntent('Train on the GPU, not on the CPU', { demand: 'require-gpu', workload: 'ml' });
  expectIntent('Train the model with CUDA', { demand: 'require-gpu', backend: 'cuda', workload: 'ml' });
  expectIntent('Start the training run on ROCm', { demand: 'require-gpu', backend: 'rocm' });
  expectIntent('Run the benchmark on Metal', {
    demand: 'require-gpu',
    backend: 'metal',
    workload: 'compute',
  });
  expectIntent('Fine-tune the model, it needs at least 24GB of VRAM', {
    demand: 'require-gpu',
    minVramBytes: 24 * GIB,
  });
  expectIntent('Train the model. It needs a GPU with 16 GB VRAM.', {
    demand: 'require-gpu',
    minVramBytes: 16 * GIB,
  });
  expectIntent('Train the model with 0 GB of VRAM', { demand: 'prefer-gpu', minVramBytes: 0 });
});

test('CPU-only, fallback and remote requests soften or remove the GPU demand', () => {
  expectIntent('Run the training on CPU only', { demand: 'cpu', workload: 'ml' });
  expectIntent("Train the model but don't use the GPU", { demand: 'cpu', workload: 'ml' });
  expectIntent('Train on the GPU if available, otherwise fall back to CPU', {
    demand: 'prefer-gpu',
    workload: 'ml',
  });
  expectIntent('Run inference with CUDA if available', { demand: 'prefer-gpu', backend: 'cuda' });
  expectIntent('Run inference through the hosted API', { demand: 'cpu' });
  expectIntent('Train the model in the cloud', { demand: 'cpu' });
});

test('short continuations inherit the previous intent and new tasks reset it', () => {
  const previous = inferCompute('Train the model with CUDA, it needs 24GB of VRAM');
  assert.equal(previous.demand, 'require-gpu');

  for (const prompt of ['run that again', 'Try again', 'ok, continue']) {
    expectIntent(
      prompt,
      { demand: 'require-gpu', backend: 'cuda', minVramBytes: 24 * GIB, workload: 'ml' },
      previous,
    );
  }
  expectIntent(
    'try again with 48GB VRAM',
    { demand: 'require-gpu', backend: 'cuda', minVramBytes: 48 * GIB },
    previous,
  );
  expectIntent('run that again on CPU only', { demand: 'cpu', minVramBytes: 0, workload: 'ml' }, previous);
  expectIntent('Now update the changelog', { demand: 'cpu', workload: 'general' }, previous);
  expectIntent('rerun the unit tests', { demand: 'cpu', workload: 'test' }, previous);
  expectIntent('run that again', { demand: 'cpu', workload: 'general' });
});

test('reasons are stock strings and input is bounded', () => {
  const secret = 'zebra-quartz-prompt';
  const reasons = new Set<string>();
  for (const prompt of [
    `Train the ${secret} model with CUDA`,
    `Run the ${secret} simulation on CPU only`,
    `Refactor ${secret}`,
    `Run inference on ${secret} through the hosted API`,
  ]) {
    const { reason } = inferCompute(prompt);
    assert.ok(reason.length > 0 && !reason.includes(secret));
    reasons.add(reason);
  }
  assert.equal(reasons.size, 4);
  assert.equal(inferCompute(`${'lorem ipsum '.repeat(100_000)}. Train the model with CUDA`).demand, 'cpu');
});

test('command options, separate requirements and changes of subject', () => {
  const previous = expectIntent('Run python train.py --device=cuda:0', {
    demand: 'require-gpu',
    backend: 'cuda',
    workload: 'ml',
  });
  expectIntent('Run python train.py --device cpu', { demand: 'cpu' });
  expectIntent('Run the solver. GPU required.', { demand: 'require-gpu' });
  expectIntent(
    'Run that again with 12 GB of VRAM',
    { demand: 'require-gpu', backend: 'cuda', minVramBytes: 12 * GIB },
    previous,
  );
  expectIntent('Go ahead and explain the code', { demand: 'cpu' }, previous);
  expectIntent('Run a migration for the dataset', { demand: 'cpu' });
  expectIntent("Train the model but don't use CUDA", { demand: 'cpu' });
  expectIntent('Write instructions for python train.py --device cuda', { demand: 'cpu' });
});

test('a one-line prompt that is itself a command is a request to run it', () => {
  expectIntent('python train.py --device cuda:0', { demand: 'require-gpu', backend: 'cuda', workload: 'ml' });
  expectIntent('python3 -m bench --accelerator=mps', {
    demand: 'require-gpu',
    backend: 'metal',
    workload: 'compute',
  });
  expectIntent('torchrun --nproc_per_node=2 train.py --device=cuda', {
    demand: 'require-gpu',
    backend: 'cuda',
    workload: 'ml',
  });
  expectIntent('uv run python infer.py --device rocm', {
    demand: 'require-gpu',
    backend: 'rocm',
    workload: 'ml',
  });
  expectIntent('CUDA_VISIBLE_DEVICES=0 python train.py', {
    demand: 'prefer-gpu',
    backend: 'any',
    workload: 'ml',
  });
  expectIntent('python train.py --device cpu', {
    demand: 'cpu',
    workload: 'ml',
    reason: 'CPU-only execution requested',
  });
  expectIntent('python manage.py migrate', { demand: 'cpu', workload: 'general' });
});

test('commands that are mentioned, quoted, pasted or to be written are not requests', () => {
  for (const prompt of [
    'Python is a good fit for CUDA programming',
    'Write a README section showing `python train.py --device cuda`',
    'Add a Makefile target that calls python train.py --device cuda',
    'Example: python train.py --device cuda',
    '`python train.py --device cuda`',
    '"python train.py --device cuda" is the documented example',
    'Why does python train.py --device cuda crash?',
    'python train.py --device cuda fails with out of memory',
    'python train.py --help',
    'torchrun --version',
    'Fix this script:\npython train.py --device cuda',
    'python train.py --device cuda\nTraceback (most recent call last):\nRuntimeError: CUDA out of memory',
    'import torch\npython3 -m bench --accelerator=mps\ntorchrun --nproc_per_node=2 train.py --device=cuda',
  ]) {
    expectIntent(prompt, { demand: 'cpu', backend: 'any', minVramBytes: 0, workload: 'general' });
  }
});

test('a hard CPU-only instruction survives incidental preference and availability wording', () => {
  for (const prompt of [
    'Run inference CPU only, even if CUDA is available',
    'Run inference CPU only, even if one is available',
    'Run inference on CPU only, I prefer reproducible results',
    "Train the model, don't use the GPU even if one is available",
    'Train the model without a GPU if possible',
  ]) {
    expectIntent(prompt, {
      demand: 'cpu',
      backend: 'any',
      workload: 'ml',
      reason: 'CPU-only execution requested',
    });
  }
  for (const prompt of [
    'Train on the GPU if available, CPU only as a fallback',
    'Use the GPU to train the model if available, otherwise CPU only',
    'Train with the GPU if available; without a GPU, use the CPU',
    'Train the model, prefer the GPU but run on CPU if needed',
  ]) {
    expectIntent(prompt, { demand: 'prefer-gpu', workload: 'ml', reason: 'GPU preferred with CPU fallback' });
  }
});
