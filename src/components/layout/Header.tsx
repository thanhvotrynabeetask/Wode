import React, { useRef, useState, useEffect, useCallback } from 'react';
import { Save, Settings, FolderOpen, FilePlus, Download, Upload, ChevronDown, LogOut, Layers, Bot, Globe, Columns } from 'lucide-react';
import { useProjectStore, syncActiveDiagramToDiagrams } from '../../store/useProjectStore';
import { useUIStore } from '../../store/useUIStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { Button } from '../common/Button';
import { ExitFlowDialog } from '../common/ExitFlowDialog';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { MCPStatusModal } from '../common/MCPStatusModal';
import { MultiOpenModal, ParsedDiagramItem } from '../common/MultiOpenModal';
import { useMCPLiveSync } from '../../hooks/useMCPLiveSync';
import { FileSystemService } from '../../services/FileSystemService';
import { ExportService, ExportOptions } from '../../services/ExportService';
import { ImportService } from '../../services/ImportService';
import { APP_NAME } from '../../utils/constants';
import { DiagramMode } from '../../types/schema';
import { useTranslation } from '../../i18n';

type PendingAction = 'new' | 'exit' | 'open';
type OpenFileMode = 'replace' | 'append' | 'new_tabs' | 'choose' | 'tab_choose';

export const Header: React.FC = () => {
  const {
    schema,
    isDirty,
    setProjectName,
    loadSchema,
    openSchemasInSeparateTabs,
    openSchemasInSingleTab,
    newProject,
    markClean,
  } = useProjectStore();
  const { openSettings, addToast, clearSelection } = useUIStore();
  const workspacePath = useSettingsStore((s) => s.workspacePath);
  const { isConnected: isMCPConnected } = useMCPLiveSync();
  const { t, language, setLanguage } = useTranslation();

  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(schema.metadata.project_name);
  const [isSaving, setIsSaving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showOpenMenu, setShowOpenMenu] = useState(false);
  const [showNewMenu, setShowNewMenu] = useState(false);
  const [showMCPModal, setShowMCPModal] = useState(false);
  const [multiOpenItems, setMultiOpenItems] = useState<ParsedDiagramItem[] | null>(null);
  const openModeRef = useRef<OpenFileMode>('replace');

  useEffect(() => {
    if (!editingName) {
      setNameInput(schema.metadata.project_name);
    }
  }, [schema.metadata.project_name, editingName]);

  // Dialog states for exit / reset flow
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [pendingNewMode, setPendingNewMode] = useState<DiagramMode>('default');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [showCleanExitConfirm, setShowCleanExitConfirm] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const newButtonRef = useRef<HTMLDivElement>(null);
  const openButtonRef = useRef<HTMLDivElement>(null);
  const exportButtonRef = useRef<HTMLDivElement>(null);

  const handleNameBlur = () => {
    setEditingName(false);
    if (nameInput.trim()) setProjectName(nameInput.trim());
    else setNameInput(schema.metadata.project_name);
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const fullSchema = {
        ...schema,
        diagrams: syncActiveDiagramToDiagrams(schema),
      };
      const res = await FileSystemService.saveProject(fullSchema);
      if (res && res.canceled) {
        return;
      }
      markClean();
      addToast('success', `Đã lưu dự án: ${res.fileName}`);
    } catch (err) {
      addToast('error', `Lỗi khi lưu: ${(err as Error).message}`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportHTML = async (darkMode: boolean) => {
    setShowExportMenu(false);
    setIsExporting(true);
    try {
      const { expandedListings } = useUIStore.getState();
      const canvasIsDark = useSettingsStore.getState().theme === 'dark';
      const options: ExportOptions = {
        darkMode,
        canvasIsDark,
        expandedListings,
        useLiveCanvas: true,
      };
      const fullSchema = {
        ...schema,
        diagrams: syncActiveDiagramToDiagrams(schema),
      };
      const fileName = await ExportService.exportHTML(fullSchema, options);
      addToast('success', `Đã xuất HTML ${darkMode ? '(Dark Mode)' : '(Light Mode)'}: ${fileName}`);
    } catch (err) {
      addToast('error', `Lỗi khi xuất HTML: ${(err as Error).message}`);
    } finally {
      setIsExporting(false);
    }
  };

  const executeLoadFile = async (file: File) => {
    try {
      const loaded = await ImportService.parseFile(file);
      loadSchema(loaded);
      setNameInput(loaded.metadata.project_name);
      clearSelection();
      addToast('success', `Đã mở dự án từ ${file.name}`);
    } catch (err) {
      addToast('error', `Không thể mở file: ${(err as Error).message}`);
    }
  };

  const processSelectedFiles = useCallback(
    async (files: File[], mode: OpenFileMode) => {
      if (files.length === 0) return;

      const parsedItems: ParsedDiagramItem[] = [];
      for (const file of files) {
        try {
          const parsed = await ImportService.parseFile(file);
          parsedItems.push({ schema: parsed, fileName: file.name });
        } catch (err) {
          addToast('error', `Lỗi đọc ${file.name}: ${(err as Error).message}`);
        }
      }
      if (parsedItems.length === 0) return;

      const hasMultiDiagrams =
        parsedItems.length > 1 || (parsedItems[0].schema.diagrams?.length || 0) > 1;

      if (mode === 'new_tabs') {
        const res = openSchemasInSeparateTabs(parsedItems);
        clearSelection();
        addToast('success', `Đã mở ${res.openedCount} sơ đồ thành các Tab riêng.`);
        return;
      }

      if (mode === 'append') {
        const res = openSchemasInSingleTab(parsedItems, 'current');
        clearSelection();
        addToast(
          'success',
          `Đã ghép thêm ${res.addedCount} sơ đồ (${res.firstTitle}${res.addedCount > 1 ? '...' : ''}) vào Tab hiện tại!`
        );
        return;
      }

      if (mode === 'tab_choose') {
        if (hasMultiDiagrams) {
          setMultiOpenItems(parsedItems);
        } else {
          const res = openSchemasInSeparateTabs(parsedItems);
          clearSelection();
          addToast('success', `Đã mở "${parsedItems[0].schema.metadata?.project_name || parsedItems[0].fileName}" vào Tab mới (${res.openedCount}).`);
        }
        return;
      }

      if (mode === 'choose' || hasMultiDiagrams) {
        if (hasMultiDiagrams) {
          setMultiOpenItems(parsedItems);
          return;
        }
      }

      // Single file replace
      const singleFile = files[0];
      if (isDirty) {
        setPendingFile(singleFile);
        setPendingAction('open');
      } else {
        await executeLoadFile(singleFile);
      }
    },
    [addToast, clearSelection, isDirty, openSchemasInSeparateTabs, openSchemasInSingleTab]
  );

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    const currentMode = openModeRef.current;
    openModeRef.current = 'replace';
    e.target.value = '';
    if (files.length === 0) return;
    await processSelectedFiles(files, currentMode);
  };

  const handleNewProjectClick = (mode: DiagramMode = 'default') => {
    setShowNewMenu(false);
    if (isDirty) {
      setPendingNewMode(mode);
      setPendingAction('new');
    } else {
      newProject(mode);
      setNameInput(mode === 'aio' ? 'Untitled AIO Project' : 'Untitled Project');
      addToast('info', mode === 'aio' ? t('header.newAioToast') : 'Đã tạo dự án mới');
    }
  };

  const handleExitClick = () => {
    if (isDirty) {
      setPendingAction('exit');
    } else {
      const hasContent =
        schema.frames.length > 0 || schema.roles.length > 0 || (schema.nodes || []).length > 0;
      if (hasContent) {
        setShowCleanExitConfirm(true);
      } else {
        addToast('info', 'Sơ đồ đang ở trạng thái trống.');
      }
    }
  };

  const handleConfirmPendingAction = async () => {
    const action = pendingAction;
    const file = pendingFile;
    setPendingAction(null);
    setPendingFile(null);

    if (action === 'new') {
      newProject(pendingNewMode);
      setNameInput(pendingNewMode === 'aio' ? 'Untitled AIO Project' : 'Untitled Project');
      addToast('info', pendingNewMode === 'aio' ? t('header.newAioToast') : 'Đã tạo sơ đồ mới.');
    } else if (action === 'exit') {
      newProject();
      setNameInput('Untitled Project');
      addToast('info', 'Đã đóng phiên làm việc.');
    } else if (action === 'open' && file) {
      await executeLoadFile(file);
    }
  };

  // Close dropdown menus when clicking outside
  useEffect(() => {
    if (!showExportMenu && !showOpenMenu && !showNewMenu) return;
    const handler = (e: MouseEvent) => {
      if (exportButtonRef.current && !exportButtonRef.current.contains(e.target as Node)) {
        setShowExportMenu(false);
      }
      if (openButtonRef.current && !openButtonRef.current.contains(e.target as Node)) {
        setShowOpenMenu(false);
      }
      if (newButtonRef.current && !newButtonRef.current.contains(e.target as Node)) {
        setShowNewMenu(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showExportMenu, showOpenMenu, showNewMenu]);

  // Support triggering file open or drop from other components (e.g. TabBar, AppShell, CanvasSubToolbar)
  useEffect(() => {
    const handleCustomOpen = (e: Event) => {
      const customEvent = e as CustomEvent<{ mode?: OpenFileMode }>;
      openModeRef.current = customEvent.detail?.mode || 'replace';
      fileInputRef.current?.click();
    };
    const handleDroppedFiles = (e: Event) => {
      const customEvent = e as CustomEvent<{ files?: File[] }>;
      const dropped = customEvent.detail?.files || [];
      if (dropped.length > 0) {
        processSelectedFiles(dropped, 'tab_choose');
      }
    };
    window.addEventListener('wode:open-file', handleCustomOpen);
    window.addEventListener('wode:open-dropped-files', handleDroppedFiles);
    return () => {
      window.removeEventListener('wode:open-file', handleCustomOpen);
      window.removeEventListener('wode:open-dropped-files', handleDroppedFiles);
    };
  }, [processSelectedFiles]);

  return (
    <>
      <header className="min-h-12 bg-white dark:bg-slate-900 border-b border-gray-200 dark:border-slate-800 flex flex-wrap items-center px-4 py-1.5 gap-x-3 gap-y-1.5 shrink-0 z-[60]">
        {/* Hidden File Input for Open / Import (supports multiple files) */}
        <input
          type="file"
          multiple
          ref={fileInputRef}
          accept=".json,.html"
          className="hidden"
          onChange={handleFileChange}
        />

        {/* Logo */}
        <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400 font-bold text-base select-none mr-2">
          <svg viewBox="0 0 20 20" fill="none" className="w-5 h-5">
            <rect x="1" y="4" width="6" height="5" rx="1" fill="currentColor" fillOpacity="0.9" />
            <rect x="1" y="11" width="6" height="5" rx="1" fill="currentColor" fillOpacity="0.5" />
            <rect x="13" y="7" width="6" height="5" rx="1" fill="currentColor" fillOpacity="0.9" />
            <line x1="7" y1="6.5" x2="13" y2="9.5" stroke="currentColor" strokeWidth="1" strokeOpacity="0.7" />
            <line x1="7" y1="13.5" x2="13" y2="9.5" stroke="currentColor" strokeWidth="1" strokeOpacity="0.7" />
          </svg>
          {APP_NAME}
        </div>

        {/* Project name */}
        {editingName ? (
          <input
            autoFocus
            className="text-sm font-semibold text-gray-800 dark:text-slate-100 border-b-2 border-blue-500 outline-none bg-transparent px-1 py-0.5 w-52"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            onBlur={handleNameBlur}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleNameBlur();
              if (e.key === 'Escape') {
                setEditingName(false);
                setNameInput(schema.metadata.project_name);
              }
            }}
          />
        ) : (
          <span
            className="text-sm font-semibold text-gray-800 dark:text-slate-100 cursor-pointer hover:text-blue-600 dark:hover:text-blue-400 px-1.5 py-0.5 rounded hover:bg-blue-50 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5"
            onClick={() => {
              setEditingName(true);
              setNameInput(schema.metadata.project_name);
            }}
            title="Click để đổi tên sơ đồ"
          >
            {schema.metadata.project_name}
            {schema.diagram_mode === 'aio' && (
              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                AIO
              </span>
            )}
            {isDirty && (
              <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" title="Chưa lưu thay đổi" />
            )}
          </span>
        )}

        <div className="flex-1" />

        {/* Action Buttons - New Diagram Dropdown (Default vs AIO) */}
        <div ref={newButtonRef} className="relative">
          <Button
            variant="ghost"
            size="sm"
            icon={<FilePlus size={15} />}
            onClick={() => setShowNewMenu((v) => !v)}
            title={t('header.newDiagram')}
          >
            {t('common.add')}
            <ChevronDown size={12} className="ml-0.5" />
          </Button>

          {showNewMenu && (
            <div
              className="absolute left-0 top-full mt-1 w-72 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg shadow-xl z-50 py-1"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <button
                className="w-full text-left px-3 py-2 text-xs text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700 flex flex-col gap-0.5"
                onClick={() => handleNewProjectClick('default')}
              >
                <span className="font-semibold flex items-center gap-1.5 text-gray-800 dark:text-slate-100">
                  <FilePlus size={14} className="text-blue-500" />
                  {t('header.newDefaultMode')}
                </span>
                <span className="text-[10px] text-gray-500 dark:text-slate-400 pl-5">
                  {t('header.newDefaultModeDesc')}
                </span>
              </button>

              <div className="border-t border-gray-100 dark:border-slate-700 my-1" />

              <button
                className="w-full text-left px-3 py-2 text-xs text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700 flex flex-col gap-0.5"
                onClick={() => handleNewProjectClick('aio')}
              >
                <span className="font-semibold flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400">
                  <Layers size={14} />
                  {t('header.newAioMode')}
                </span>
                <span className="text-[10px] text-gray-500 dark:text-slate-400 pl-5">
                  {t('header.newAioModeDesc')}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Open Dropdown */}
        <div ref={openButtonRef} className="relative">
          <Button
            variant="ghost"
            size="sm"
            icon={<FolderOpen size={15} />}
            onClick={() => setShowOpenMenu((v) => !v)}
            title={t('header.openDiagram')}
          >
            {t('header.openDiagram').split(' ')[0]}
            <ChevronDown size={12} className="ml-0.5" />
          </Button>

          {showOpenMenu && (
            <div
              className="absolute left-0 top-full mt-1 w-80 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg shadow-xl z-50 py-1"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <button
                className="w-full text-left px-3 py-2 text-xs text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700 flex flex-col gap-0.5"
                onClick={() => {
                  setShowOpenMenu(false);
                  openModeRef.current = 'replace';
                  fileInputRef.current?.click();
                }}
              >
                <span className="font-semibold flex items-center gap-1.5 text-gray-800 dark:text-slate-100">
                  <FolderOpen size={14} className="text-blue-500" />
                  {t('header.openReplace')}
                </span>
              </button>

              <div className="border-t border-gray-100 dark:border-slate-700 my-1" />

              <button
                className="w-full text-left px-3 py-2 text-xs text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700 flex flex-col gap-0.5"
                onClick={() => {
                  setShowOpenMenu(false);
                  openModeRef.current = 'new_tabs';
                  fileInputRef.current?.click();
                }}
              >
                <span className="font-semibold flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400">
                  <Columns size={14} />
                  {t('header.openNewTabs')}
                </span>
              </button>

              <button
                className="w-full text-left px-3 py-2 text-xs text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700 flex flex-col gap-0.5"
                onClick={() => {
                  setShowOpenMenu(false);
                  openModeRef.current = 'append';
                  fileInputRef.current?.click();
                }}
              >
                <span className="font-semibold flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                  <Layers size={14} />
                  {t('header.openAppend')}
                </span>
              </button>
            </div>
          )}
        </div>

        <Button
          variant={isDirty ? 'primary' : 'secondary'}
          size="sm"
          icon={<Save size={15} />}
          loading={isSaving}
          onClick={handleSave}
          title={workspacePath ? `${t('header.saveProject')}: ${workspacePath}` : t('header.saveProject')}
        >
          {t('common.save')}
        </Button>

        <div className="w-px h-5 bg-gray-200 dark:bg-slate-700 mx-1" />

        <Button
          variant="ghost"
          size="sm"
          icon={<Upload size={15} />}
          onClick={() => {
            openModeRef.current = 'choose';
            fileInputRef.current?.click();
          }}
          title="Import JSON / HTML (1 hoặc nhiều file)"
        >
          Import
        </Button>

        {/* Export Dropdown */}
        <div ref={exportButtonRef} className="relative">
          <Button
            variant="ghost"
            size="sm"
            icon={<Download size={15} />}
            loading={isExporting}
            onClick={() => setShowExportMenu((v) => !v)}
            title={t('header.exportMenu')}
          >
            {t('header.exportMenu')}
            <ChevronDown size={12} className="ml-0.5" />
          </Button>

          {showExportMenu && (
            <div
              className="absolute right-0 top-full mt-1 w-52 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg shadow-xl z-50 py-1"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <button
                className="w-full text-left px-3 py-2 text-xs text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700 flex items-center gap-2"
                onClick={() => handleExportHTML(false)}
              >
                <span className="w-3 h-3 rounded-full bg-white border border-gray-300" />
                {t('header.exportHTMLLight')}
              </button>
              <button
                className="w-full text-left px-3 py-2 text-xs text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700 flex items-center gap-2"
                onClick={() => handleExportHTML(true)}
              >
                <span className="w-3 h-3 rounded-full bg-slate-900 border border-slate-600" />
                {t('header.exportHTMLDark')}
              </button>
            </div>
          )}
        </div>

        <div className="w-px h-5 bg-gray-200 dark:bg-slate-700 mx-1" />

        {/* Language Quick Switcher */}
        <button
          type="button"
          onClick={() => setLanguage(language === 'en' ? 'vi' : 'en')}
          className="flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded-md border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
          title={language === 'en' ? 'Chuyển sang Tiếng Việt' : 'Switch to English'}
        >
          <Globe size={13} className="text-blue-500" />
          <span>{language === 'en' ? 'EN' : 'VI'}</span>
        </button>

        {/* MCP Agent Connector Status */}
        <Button
          variant={isMCPConnected ? 'primary' : 'ghost'}
          size="sm"
          icon={<Bot size={15} className={isMCPConnected ? 'text-emerald-300 animate-pulse' : 'text-gray-400'} />}
          onClick={() => setShowMCPModal(true)}
          title={isMCPConnected ? t('header.mcpConnected') : t('header.mcpStandby')}
          className={isMCPConnected ? 'bg-emerald-600 hover:bg-emerald-700 text-white font-medium' : 'text-gray-600 dark:text-slate-300'}
        >
          <span className="hidden sm:inline">MCP</span>
        </Button>

        <Button
          variant="ghost"
          size="sm"
          icon={<Settings size={15} />}
          onClick={openSettings}
          title={t('header.settings')}
        />

        <Button
          variant="ghost"
          size="sm"
          icon={<LogOut size={15} />}
          onClick={handleExitClick}
          title={t('header.exit')}
          className="text-gray-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
        />
      </header>

      {/* Exit / Unsaved changes confirmation dialog */}
      <ExitFlowDialog
        isOpen={pendingAction !== null}
        onClose={() => {
          setPendingAction(null);
          setPendingFile(null);
        }}
        onConfirmExit={handleConfirmPendingAction}
        title={
          pendingAction === 'new'
            ? 'Xác nhận tạo sơ đồ mới'
            : pendingAction === 'open'
            ? 'Xác nhận mở sơ đồ khác'
            : 'Xác nhận đóng sơ đồ'
        }
        description={
          pendingAction === 'new'
            ? 'Sơ đồ hiện tại có những thay đổi chưa được lưu. Bạn có muốn lưu sơ đồ trước khi tạo sơ đồ mới không?'
            : pendingAction === 'open'
            ? 'Sơ đồ hiện tại có những thay đổi chưa được lưu. Bạn có muốn lưu sơ đồ trước khi mở file mới không?'
            : 'Sơ đồ hiện tại có những thay đổi chưa được lưu. Bạn có muốn lưu sơ đồ trước khi đóng phiên làm việc không?'
        }
        saveButtonLabel={
          pendingAction === 'new'
            ? 'Lưu sơ đồ & Tạo mới'
            : pendingAction === 'open'
            ? 'Lưu sơ đồ & Mở file'
            : 'Lưu sơ đồ & Thoát'
        }
        discardButtonLabel={
          pendingAction === 'new'
            ? 'Không lưu & Tạo mới'
            : pendingAction === 'open'
            ? 'Không lưu & Mở file'
            : 'Không lưu & Thoát'
        }
      />

      {/* Clean Exit Confirmation (when no dirty changes, but user clicks Exit with content) */}
      {showCleanExitConfirm && (
        <ConfirmDialog
          isOpen={true}
          title="Đóng sơ đồ hiện tại"
          message="Bạn có chắc muốn đóng sơ đồ này và bắt đầu lại với khung vẽ trống không?"
          confirmLabel="Đóng sơ đồ"
          variant="primary"
          onConfirm={() => {
            newProject();
            setNameInput('Untitled Project');
            setShowCleanExitConfirm(false);
            addToast('info', 'Đã đóng sơ đồ.');
          }}
          onCancel={() => setShowCleanExitConfirm(false)}
        />
      )}

      {/* Multi-Diagram Open Mode Modal (1 Tab vs Separate Tabs) */}
      <MultiOpenModal
        isOpen={Boolean(multiOpenItems && multiOpenItems.length > 0)}
        items={multiOpenItems || []}
        onClose={() => setMultiOpenItems(null)}
        onSeparateTabs={() => {
          if (!multiOpenItems) return;
          const res = openSchemasInSeparateTabs(multiOpenItems);
          setMultiOpenItems(null);
          clearSelection();
          addToast('success', `Đã mở ${res.openedCount} sơ đồ thành các Tab riêng.`);
        }}
        onCombineNewTab={() => {
          if (!multiOpenItems) return;
          const res = openSchemasInSingleTab(multiOpenItems, 'new_tab');
          setMultiOpenItems(null);
          clearSelection();
          addToast('success', `Đã gom ${res.addedCount} sơ đồ vào 1 Tab mới.`);
        }}
        onAppendCurrentTab={() => {
          if (!multiOpenItems) return;
          const res = openSchemasInSingleTab(multiOpenItems, 'current');
          setMultiOpenItems(null);
          clearSelection();
          addToast('success', `Đã nối thêm ${res.addedCount} sơ đồ vào Tab hiện tại.`);
        }}
      />

      {/* MCP Connector Info Modal */}
      <MCPStatusModal
        isOpen={showMCPModal}
        onClose={() => setShowMCPModal(false)}
        isConnected={isMCPConnected}
      />
    </>
  );
};
