import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inferCompute, type ComputeIntent } from '../packages/worker/src/task-compute.ts';

const GIB = 1024 ** 3;

function pinned(prompt: string, expected: Partial<ComputeIntent> = {}, previous?: ComputeIntent) {
  const actual = inferCompute(prompt, previous);
  assert.equal(actual.environmentPinned, true, `environmentPinned for: ${prompt}`);
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(actual[key as keyof ComputeIntent], value, `${key} for: ${prompt}`);
  }
  return actual;
}

// The flag is absent, not false, so intents without it keep their legacy shape.
function unpinned(prompt: string, expected: Partial<ComputeIntent> = {}, previous?: ComputeIntent) {
  const actual = inferCompute(prompt, previous);
  assert.equal('environmentPinned' in actual, false, `environmentPinned for: ${prompt}`);
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(actual[key as keyof ComputeIntent], value, `${key} for: ${prompt}`);
  }
  return actual;
}

test('project launchers pin the environment and keep the workload and backend', () => {
  pinned('uv run python train.py --device cuda', { demand: 'require-gpu', backend: 'cuda', workload: 'ml' });
  pinned('uv run python infer.py --device rocm', { demand: 'require-gpu', backend: 'rocm', workload: 'ml' });
  pinned('uv run train.py', { demand: 'prefer-gpu', workload: 'ml' });
  pinned('uv run --with rich train.py --device cpu', { demand: 'cpu', workload: 'ml' });
  pinned('poetry run pytest tests/unit', { demand: 'cpu', workload: 'test' });
  pinned('poetry run pytest -q', { demand: 'cpu', workload: 'test' });
  pinned('pipenv run python manage.py migrate', { demand: 'cpu', workload: 'general' });
  pinned('conda run -n ml-gpu python train.py --device cuda', {
    demand: 'require-gpu',
    backend: 'cuda',
    workload: 'ml',
  });
  pinned('conda run --name research torchrun --nproc_per_node=2 train.py --device=cuda', {
    demand: 'require-gpu',
    backend: 'cuda',
    workload: 'ml',
    torch: true,
  });
  pinned('CUDA_VISIBLE_DEVICES=0 uv run python train.py', {
    demand: 'prefer-gpu',
    workload: 'ml',
    devicePinned: true,
  });
});

test('an interpreter chosen by path or version pins the environment', () => {
  pinned('.venv/bin/python train.py', { demand: 'prefer-gpu', workload: 'ml' });
  pinned('.venv\\Scripts\\python.exe train.py --device cuda:0', {
    demand: 'require-gpu',
    backend: 'cuda',
    workload: 'ml',
    devicePinned: true,
  });
  pinned('venv/bin/python -m pytest tests', { demand: 'cpu', workload: 'test' });
  pinned('/opt/conda/envs/research/bin/python infer.py --device mps', {
    demand: 'require-gpu',
    backend: 'metal',
    workload: 'ml',
  });
  pinned('C:\\Users\\me\\envs\\ml\\python.exe train.py', { workload: 'ml' });
  pinned('py -3.12 train.py', { demand: 'prefer-gpu', workload: 'ml' });
  pinned('py -3.12 -m pytest', { demand: 'cpu', workload: 'test' });
  pinned('python3.12 train.py --device cuda', { demand: 'require-gpu', backend: 'cuda' });
  pinned('source .venv/bin/activate && python train.py --device cuda', {
    demand: 'require-gpu',
    backend: 'cuda',
    workload: 'ml',
  });
  // The environment's own name is not the workload.
  pinned('/home/me/envs/training/bin/python manage.py migrate', { demand: 'cpu', workload: 'general' });
  pinned('conda run -n training python manage.py migrate', { demand: 'cpu', workload: 'general' });
});

test('a request to run such a command pins the environment too', () => {
  pinned('Run uv run pytest -q', { demand: 'cpu', workload: 'test' });
  pinned('Please run .venv/bin/python train.py --device cuda', {
    demand: 'require-gpu',
    backend: 'cuda',
    workload: 'ml',
  });
  pinned('Run `conda run -n ml python train.py`', { demand: 'prefer-gpu', workload: 'ml' });
  pinned('Can you run poetry run python bench.py --device cuda?', { demand: 'require-gpu', backend: 'cuda' });
  pinned('Fix the import first. Then run uv run python train.py', { workload: 'ml' });
});

test('an explicit request to run inside a virtualenv or conda env pins it', () => {
  pinned('Run the tests in the .venv virtualenv', { demand: 'cpu', workload: 'test' });
  pinned('Run the tests in .venv', { demand: 'cpu', workload: 'test' });
  pinned('Train the model using the conda env ml-gpu', { demand: 'prefer-gpu', workload: 'ml' });
  pinned('Train the model with CUDA inside the `research` conda environment', {
    demand: 'require-gpu',
    backend: 'cuda',
    workload: 'ml',
  });
  pinned('Execute the simulation inside my project virtualenv', {
    demand: 'prefer-gpu',
    workload: 'compute',
  });
  pinned('Activate the research conda environment and run the benchmark', { demand: 'cpu' });
  pinned('conda activate ml then train the model', { demand: 'prefer-gpu', workload: 'ml' });
  pinned('Run train.py with ~/envs/ml/bin/python', { demand: 'prefer-gpu', workload: 'ml' });
  pinned('Run the tests with poetry', { demand: 'cpu', workload: 'test' });
  pinned('Could you run the unit tests using the project venv?', { demand: 'cpu', workload: 'test' });
});

test('plain commands and prompts keep their legacy shape', () => {
  unpinned('python train.py --device cuda:0', { demand: 'require-gpu', backend: 'cuda', workload: 'ml' });
  unpinned('python3 -m bench --accelerator=mps', { demand: 'require-gpu', backend: 'metal' });
  unpinned('torchrun --nproc_per_node=2 train.py --device=cuda', { demand: 'require-gpu', workload: 'ml' });
  unpinned('Run python train.py --device=cuda:0', { demand: 'require-gpu', workload: 'ml' });
  unpinned('Train the classifier on the local dataset for 10 epochs', {
    demand: 'prefer-gpu',
    workload: 'ml',
  });
  unpinned('Run the unit tests', { demand: 'cpu', workload: 'test' });
  unpinned('', { demand: 'cpu', workload: 'general' });
  assert.deepEqual(Object.keys(inferCompute('Run the unit tests')).sort(), [
    'backend',
    'demand',
    'minVramBytes',
    'reason',
    'workload',
  ]);
});

test('authoring, quoting, explanation and reported failures do not pin', () => {
  for (const prompt of [
    'Write a README section showing `uv run pytest`',
    'Explain what poetry run pytest does',
    'Add a Makefile target that calls .venv/bin/python train.py',
    'Add a CI step that runs uv run pytest',
    'Example: uv run python train.py --device cuda',
    '`uv run pytest`',
    '"uv run python train.py" is the documented example',
    'Why does uv run python train.py crash?',
    'Why does .venv/bin/python train.py crash?',
    'uv run python train.py fails with ModuleNotFoundError',
    'uv run --help',
    'uv run is the command we document',
    'Refactor the poetry run wrapper',
    'Fix this script:\n.venv/bin/python train.py --device cuda',
    'uv run python train.py\nTraceback (most recent call last):\nModuleNotFoundError: No module named torch',
    'How do I run the tests in the conda env?',
    'Document how to run the tests in the conda env',
    'Write the training script for the conda env but do not run it yet',
    'Add virtualenv detection to the worker',
    "Don't run uv run pytest yet",
  ]) {
    unpinned(prompt, { demand: 'cpu', backend: 'any', minVramBytes: 0, workload: 'general' });
  }
});

test('environments that are not a particular place to run do not pin', () => {
  unpinned('Run the tests for the venv picker', { workload: 'test' });
  unpinned('Run the unit tests in the venv module', { workload: 'test' });
  unpinned('Create a fresh virtualenv and run the tests', { workload: 'test' });
  unpinned('Run the tests in a new virtualenv', { workload: 'test' });
  unpinned('Run the tests without the venv', { workload: 'test' });
  unpinned('Run the tests with the system python, not in the venv', { workload: 'test' });
  unpinned('Train the model in the staging environment', { workload: 'ml' });
});

test('short follow-ups keep the environment and new tasks drop it', () => {
  const previous = pinned('uv run python train.py --device cuda', {
    demand: 'require-gpu',
    backend: 'cuda',
    workload: 'ml',
  });
  pinned('run that again', { demand: 'require-gpu', backend: 'cuda', workload: 'ml' }, previous);
  pinned('Rerun it', { workload: 'ml' }, previous);
  pinned('Run that again with 12 GB of VRAM', { demand: 'require-gpu', minVramBytes: 12 * GIB }, previous);
  pinned('run that again on CPU only', { demand: 'cpu', workload: 'ml' }, previous);

  unpinned('Now update the changelog', { demand: 'cpu', workload: 'general' }, previous);
  unpinned('Go ahead and explain the code', { demand: 'cpu' }, previous);
  unpinned('rerun the unit tests', { demand: 'cpu', workload: 'test' }, previous);
  unpinned('run it again with the system python', { workload: 'ml' }, previous);
  unpinned('run it again without the venv', { workload: 'ml' }, previous);

  // A follow-up can pin an environment the first prompt did not.
  const plain = unpinned('Train the model with CUDA');
  pinned('rerun it in the .venv virtualenv', { workload: 'ml' }, plain);
  unpinned('run that again', { workload: 'ml' }, plain);
});
