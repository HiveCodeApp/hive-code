/// <reference types="@webgpu/types" />
// Only fixed workloads run here. No paths, prompts, adapter details or project data cross the boundary.
import {
  compareOutput,
  referenceInput,
  MATRIX_SIZE,
  STENCIL_SIZE,
  type CheckJob,
} from '../../../packages/worker/src/compute-reference.ts';

export type DeviceCheckResult =
  'matched' | 'software' | 'unidentified' | 'unavailable' | 'matrix' | 'stencil' | 'failed';
const kernels: Record<CheckJob, string> = {
  matrix: `
    var total = 0i;
    for(var k=0u; k<n; k++){
      total += values[row*n+k] * values[n*n+k*n+col];
    }
    result[idx]=total;`,
  stencil: `
    if(row==0u || col==0u || row==n-1u || col==n-1u){
      result[idx]=0i;
      return;
    }
    result[idx]=values[idx-n]+values[idx+n]+values[idx-1u]+values[idx+1u]-4i*values[idx];`,
};

async function run(device: GPUDevice, job: CheckJob) {
  const n = job === 'matrix' ? MATRIX_SIZE : STENCIL_SIZE;
  const data = referenceInput(job);
  const size = n * n * Int32Array.BYTES_PER_ELEMENT;
  const module = device.createShaderModule({
    code: `
   @group(0) @binding(0) var<storage, read> values: array<i32>;
   @group(0) @binding(1) var<storage, read_write> result: array<i32>;
   const n = ${n}u;
   @compute @workgroup_size(8,8,1)
   fn main(@builtin(global_invocation_id) pos:vec3u){
     let row=pos.y;
     let col=pos.x;
     let idx=row*n+col;
     ${kernels[job]}
   }`,
  });
  const pipeline = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module, entryPoint: 'main' },
  });
  const src = device.createBuffer({
    size: data.byteLength,
    mappedAtCreation: true,
    usage: GPUBufferUsage.STORAGE,
  });
  new Int32Array(src.getMappedRange()).set(data);
  src.unmap();
  const dst = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  try {
    const bindings = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: src } },
        { binding: 1, resource: { buffer: dst } },
      ],
    });
    const commands = device.createCommandEncoder();
    const pass = commands.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindings);
    pass.dispatchWorkgroups(n / 8, n / 8);
    pass.end();
    commands.copyBufferToBuffer(dst, 0, read, 0, size);
    device.queue.submit([commands.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    return compareOutput(job, new Int32Array(read.getMappedRange()));
  } finally {
    read.destroy();
    dst.destroy();
    src.destroy();
  }
}
async function check(): Promise<DeviceCheckResult> {
  const adapter = await navigator.gpu?.requestAdapter();
  if (!adapter) return 'unavailable';
  const device = await adapter.requestDevice();
  try {
    for (const job of ['matrix', 'stencil'] as const) {
      if (!(await run(device, job))) return job;
    }
    const info = adapter.info;
    if (!info) return 'unidentified';
    if (
      info.isFallbackAdapter ||
      /swiftshader|llvmpipe|software|warp\b/i.test(
        [info.architecture, info.description, info.vendor].join(' '),
      )
    )
      return 'software';
    return info.isFallbackAdapter === false ? 'matched' : 'unidentified';
  } finally {
    device.destroy();
  }
}
void check().then(
  (result) => self.postMessage(result),
  () => self.postMessage('failed'),
);
