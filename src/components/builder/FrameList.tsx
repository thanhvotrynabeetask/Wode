import React, { useState } from 'react';
import { useProjectStore } from '../../store/useProjectStore';
import { useUIStore } from '../../store/useUIStore';
import { FrameCard } from './FrameCard';
import { FrameNodeSlot } from './FrameNodeSlot';
import { Button } from '../common/Button';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { Plus, Workflow } from 'lucide-react';
import { useTranslation } from '../../i18n';

export const FrameList: React.FC = () => {
  const {
    schema,
    addFrame,
    updateFrameTitle,
    removeFrame,
    reorderFrames,
    removeNodeFromFrame,
    reorderNodesInFrame,
    updateNodeInstance,
    setEdgeConfig,
    setNextFrameTarget,
  } = useProjectStore();

  const { selection, setSelectedFrame, setSelectedInstance, addToast } = useUIStore();
  const { t } = useTranslation();
  const isAioMode = (schema.diagram_mode || 'default') === 'aio';

  const [deleteConfirmFrameId, setDeleteConfirmFrameId] = useState<string | null>(null);

  const handleCreateFrame = () => {
    const nextOrder = schema.frames.length + 1;
    const defaultTitle = `${t('builder.addFrame')} ${nextOrder}`;
    addFrame(defaultTitle);
    addToast('success', t('builder.phaseCreated', { title: defaultTitle }));
  };

  const handleMoveFrame = (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= schema.frames.length) return;
    const newOrderedIds = [...schema.frames.map((f) => f.frame_id)];
    const temp = newOrderedIds[index];
    newOrderedIds[index] = newOrderedIds[targetIndex];
    newOrderedIds[targetIndex] = temp;
    reorderFrames(newOrderedIds);
  };

  const frameToDelete = schema.frames.find((f) => f.frame_id === deleteConfirmFrameId);

  return (
    <div className="flex flex-col h-full bg-gray-50/50 dark:bg-slate-900 select-none">
      {/* Header bar */}
      <div className="p-3 bg-white dark:bg-slate-900 border-b border-gray-200 dark:border-slate-800 flex items-center justify-between shrink-0">
        <div>
          <h3 className="text-xs font-bold text-gray-800 dark:text-slate-100 uppercase tracking-wider">
            {t('builder.title')}
          </h3>
          <p className="text-[10px] text-gray-400 dark:text-slate-500">
            {schema.frames.length} Frame(s) • Macro-flow
          </p>
        </div>

        <Button
          variant="primary"
          size="sm"
          icon={<Plus size={13} />}
          onClick={handleCreateFrame}
          className="text-xs py-1.5"
        >
          {t('builder.addFrame')}
        </Button>
      </div>

      {/* Frame Cards List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {schema.frames.length === 0 ? (
          <div className="space-y-3">
            <div className="p-6 text-center text-gray-400 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-xl">
              <div className="w-10 h-10 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto mb-2">
                <Workflow size={20} />
              </div>
              <p className="text-xs font-semibold text-gray-700 dark:text-slate-200 mb-1">
                {t('builder.noFramesOptional')}
              </p>
              <p className="text-[11px] text-gray-400 mb-4 max-w-xs mx-auto">
                {t('builder.noFramesDesc')}
              </p>
              <Button
                variant="primary"
                size="sm"
                icon={<Plus size={13} />}
                onClick={handleCreateFrame}
                className="mx-auto"
              >
                {t('builder.addFrame')}
              </Button>
            </div>

            {/* Standalone Nodes on diagram when no frames */}
            {(schema.nodes || []).length > 0 && (
              <div className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-gray-800 dark:text-slate-200">
                    {t('builder.tasksOnDiagram', { count: schema.nodes!.length })}
                  </span>
                  <span className="text-[10px] text-gray-400">{t('builder.standaloneNoFrame')}</span>
                </div>
                <div className="space-y-1.5">
                  {schema.nodes!.map((node, nodeIdx) => {
                    const template = schema.node_palette.find((t) => t.base_id === node.base_id);
                    const role = schema.roles.find((r) => r.id === (node.assigned_role_id || template?.role_id));
                    return (
                      <FrameNodeSlot
                        key={node.instance_id}
                        node={node}
                        index={nodeIdx}
                        total={schema.nodes!.length}
                        template={template}
                        role={role}
                        isSelected={selection.selectedInstanceId === node.instance_id}
                        onSelect={() => setSelectedInstance(node.instance_id)}
                        onRemove={() => removeNodeFromFrame('', node.instance_id)}
                        onMoveUp={() => {}}
                        onMoveDown={() => {}}
                        onUpdateCustomLabel={(label) =>
                          updateNodeInstance('', node.instance_id, { custom_label: label })
                        }
                        onUpdateNodeListings={(instanceId, listings) =>
                          updateNodeInstance('', instanceId, { listings })
                        }
                      />
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ) : (
          schema.frames.map((frame, index) => (
            <FrameCard
              key={frame.frame_id}
              frame={frame}
              allFrames={schema.frames}
              index={index}
              total={schema.frames.length}
              nodeTemplates={schema.node_palette}
              roles={schema.roles}
              selectedInstanceId={selection.selectedInstanceId}
              isAioMode={isAioMode}
              onSelectFrame={() => setSelectedFrame(frame.frame_id)}
              onSelectInstance={(instanceId) => setSelectedInstance(instanceId)}
              onUpdateTitle={(title) => updateFrameTitle(frame.frame_id, title)}
              onRemoveFrame={() => setDeleteConfirmFrameId(frame.frame_id)}
              onMoveUp={() => handleMoveFrame(index, 'up')}
              onMoveDown={() => handleMoveFrame(index, 'down')}
              onRemoveNode={(instanceId) => removeNodeFromFrame(frame.frame_id, instanceId)}
              onReorderNodes={(orderedIds) => reorderNodesInFrame(frame.frame_id, orderedIds)}
              onUpdateNodeLabel={(instanceId, label) =>
                updateNodeInstance(frame.frame_id, instanceId, { custom_label: label })
              }
              onUpdateNodeListings={(instanceId, listings) =>
                updateNodeInstance(frame.frame_id, instanceId, { listings })
              }
              onUpdateEdges={(edges) => setEdgeConfig(frame.frame_id, edges)}
              onUpdateNextFrameTarget={(targetId) =>
                setNextFrameTarget(frame.frame_id, targetId)
              }
            />
          ))
        )}
      </div>

      {/* Delete Confirmation */}
      {deleteConfirmFrameId && frameToDelete && (
        <ConfirmDialog
          isOpen={true}
          title={t('builder.deleteFrameModalTitle')}
          message={t('builder.deleteFrameModalMessage', {
            title: frameToDelete.title,
            count: frameToDelete.nodes.length,
          })}
          confirmLabel={t('common.delete')}
          variant="danger"
          onConfirm={() => {
            removeFrame(deleteConfirmFrameId);
            setDeleteConfirmFrameId(null);
            addToast('info', t('builder.phaseDeleted'));
          }}
          onCancel={() => setDeleteConfirmFrameId(null)}
        />
      )}
    </div>
  );
};
