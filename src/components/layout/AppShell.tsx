import React, { useState } from 'react';
import { Header } from './Header';
import { TabBar } from './TabBar';
import { Sidebar } from './Sidebar';
import { RolePalette } from '../palette/RolePalette';
import { FrameList } from '../builder/FrameList';
import { ConnectionPanel } from '../connections/ConnectionPanel';
import { DiagramCanvas } from '../canvas/DiagramCanvas';
import { useUIStore } from '../../store/useUIStore';
import { useTranslation } from '../../i18n';
import { FolderOpen } from 'lucide-react';

export const AppShell: React.FC = () => {
  const activePanel = useUIStore((s) => s.activePanel);
  const isSidebarExpanded = useUIStore((s) => s.isSidebarExpanded);
  const { t } = useTranslation();
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);

  const hasFileDrag = (e: React.DragEvent) =>
    Array.from(e.dataTransfer?.types || []).includes('Files');

  return (
    <div
      className="flex flex-col h-screen w-screen overflow-hidden bg-gray-100 dark:bg-slate-950 relative"
      onDragOver={(e) => {
        if (hasFileDrag(e)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          if (!isDraggingFiles) setIsDraggingFiles(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDraggingFiles(false);
        }
      }}
      onDrop={(e) => {
        if (hasFileDrag(e)) {
          e.preventDefault();
          setIsDraggingFiles(false);
          const dropped = Array.from(e.dataTransfer.files || []).filter((f) =>
            /\.(json|html)$/i.test(f.name)
          );
          if (dropped.length > 0) {
            window.dispatchEvent(
              new CustomEvent('wode:open-dropped-files', { detail: { files: dropped } })
            );
          }
        }
      }}
    >
      <Header />
      <TabBar />
      <div className="flex flex-1 overflow-hidden">
        {/* Left Sidebar */}
        <div
          className={`shrink-0 flex flex-col h-full overflow-hidden border-r border-gray-200 dark:border-slate-800 transition-all duration-300 ${
            isSidebarExpanded ? 'w-80' : 'w-12'
          }`}
        >
          <Sidebar>
            {activePanel === 'palette' && <RolePalette />}
            {activePanel === 'builder' && <FrameList />}
            {activePanel === 'connections' && <ConnectionPanel />}
          </Sidebar>
        </div>

        {/* Right Canvas */}
        <main className="flex-1 overflow-hidden relative bg-gray-50 dark:bg-[#0B0F17]">
          <DiagramCanvas />
        </main>
      </div>

      {/* File Drop Overlay */}
      {isDraggingFiles && (
        <div className="fixed inset-0 z-[80] bg-blue-950/50 backdrop-blur-xs border-2 border-dashed border-blue-400 flex items-center justify-center pointer-events-none">
          <div className="bg-white dark:bg-slate-900 border border-blue-400 rounded-2xl px-6 py-4 shadow-2xl flex items-center gap-3 text-sm font-semibold text-gray-800 dark:text-slate-100">
            <FolderOpen size={20} className="text-blue-500" />
            <span>{t('canvas.dropFilesHint')}</span>
          </div>
        </div>
      )}
    </div>
  );
};
