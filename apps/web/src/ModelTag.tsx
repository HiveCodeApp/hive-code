import { modelName } from './modelName';

/** The model chip beside tool and agent activity. The provider's own id stays in the tooltip. */
export function ModelTag({ model }: { model: string }) {
  const name = modelName(model);
  return (
    <span className="tool-model" data-tip={name === model ? undefined : model}>
      {name}
    </span>
  );
}
