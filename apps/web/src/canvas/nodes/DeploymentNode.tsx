import { memo } from 'react';
import { Handle, NodeResizer, Position, type NodeProps } from '@xyflow/react';
import { TechIcon } from '@aegon/icons';
import { deploymentCaption, type DeploymentFlowNode } from '../derive.ts';
import { CostBadge, StatusMark } from './ElementNode.tsx';
import { PendingMark } from '../../ui/Pending.tsx';
import { ThreatMark, ZoneChip } from '../../ui/Security.tsx';
import { NODE_TYPE_ICON, nodeProvider, providerTone } from './deployment-icons.tsx';
import { MIN_NODE_SIZE } from './sizes.ts';

const HANDLES = [
  { id: 't', position: Position.Top },
  { id: 'r', position: Position.Right },
  { id: 'b', position: Position.Bottom },
  { id: 'l', position: Position.Left },
] as const;

/**
 * Nodo de despliegue (C4 deployment node): un marco que aloja infraestructura, instancias y otros
 * nodos. A diferencia de un grupo, es infraestructura real: tiene tipo, tecnología, tamaño,
 * direcciones y se puede relacionar (por ejemplo, un enlace que llega a una VPC).
 */
function DeploymentNodeImpl({ data, selected }: NodeProps<DeploymentFlowNode>) {
  const el = data.element;
  const Icon = NODE_TYPE_ICON[el.node.type];
  const provider = nodeProvider(el.node.provider);
  const { caption, ids } = deploymentCaption(el);
  return (
    <div
      className="c4-deploy"
      data-provider={providerTone(el.node.provider)}
      data-status={data.status}
      data-new={data.fresh || undefined}
      data-frame-id={el.id}
      data-testid={`deploy-${el.id}`}
    >
      <NodeResizer isVisible={selected} minWidth={MIN_NODE_SIZE.deployment.w} minHeight={MIN_NODE_SIZE.deployment.h} />
      <StatusMark status={data.status} show={data.statusMark} />
      <div className="c4-deploy__edge" />
      <div className="c4-deploy__head">
        <span className="c4-deploy__icon" aria-hidden>
          {provider && !provider.icon.startsWith('glyph:') ? <TechIcon icon={provider.icon} label={provider.name} size={15} /> : <Icon size={15} strokeWidth={1.75} />}
        </span>
        <div className="c4-deploy__text">
          <div className="c4-deploy__name">
            {el.name}
            {el.node.instances && el.node.instances > 1 ? <span className="c4-deploy__count" title={`${el.node.instances} nodos iguales`}>×{el.node.instances}</span> : null}
            <ZoneChip zone={el.zone} />
            <ThreatMark entity={el} id={el.id} />
            <CostBadge id={el.id} />
          </div>
          <div className="c4-deploy__caption">{caption}</div>
          {ids ? <div className="c4-deploy__ids">{ids}</div> : null}
          {el.description?.trim() ? <div className="c4-deploy__desc">{el.description.trim()}</div> : null}
          <PendingMark items={el.pending} id={el.id} className="c4-deploy__pending" />
        </div>
      </div>
      {HANDLES.map((h) => (
        <Handle key={h.id} id={h.id} type="source" position={h.position} className="c4-handle c4-deploy__handle" />
      ))}
    </div>
  );
}

export const DeploymentNode = memo(DeploymentNodeImpl);
