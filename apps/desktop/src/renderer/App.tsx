import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  addTitleBlockTemplate,
  assignTitleBlockTemplate,
  FunctionDefinitions,
  assignCores,
  assignPlcSymbol,
  assignedWireIds,
  buildNetlist,
  createDeviceDesignationFormatter,
  createStateDesignationFormatter,
  getPageDiscipline,
  copyTitleBlockTemplate,
  createDevice,
  createLayer,
  createPage,
  createStructureNode,
  reportDefinitionCommandFactories,
  deleteDevices,
  deleteLayer,
  deletePage,
  deleteStructureNode,
  deleteTitleBlockTemplate,
  duplicatePage,
  renameTitleBlockTemplate,
  numberWires,
  renumberDevices,
  updateLayer,
  updateProjectSymbolsFromLibrary,
  upsertProjectSymbol,
  updatePage,
  updateStructureNode,
  latestRevision,
} from '@ecad/core';
import {
  AutoConnectDefault,
  TitleBlockFormat,
  type AppSettings,
  type ChangeSet,
  type Command,
  type EcadResult,
  type NewOwnerDeviceInput,
  type DeviceAssignment,
  type EcadError,
  type EcadRendererApiM3,
  type EcadRendererApiM6,
  type EcadRendererApiM15,
  type ReportPageSet,
  type EcadRendererApiM7,
  type EcadRendererApiM9,
  type EcadReportTemplateApi,
  type ProjectSearchHit,
  type ReportTemplateBody,
  type PasteDesignationMode,
  type PropertyEdit,
  type PropertyTarget,
  type SymbolLibraryFile,
  type SymbolSource,
  SymbolLibraryFormat,
  LinePresets,
  PageTabLimits,
  type EditorMenuCommand,
  type CrossReferenceTarget,
  type EditorMenuState,
  type DocumentState,
  type EntityId,
  type Layer,
  type Page,
  type RuleCheckEvaluation,
  type EcadRendererApiM10,
  type EcadRendererApiM11,
  type RuleCode,
  type RuleMessage,
  type StructureAspect,
  type StructureNode,
} from '@ecad/core/contracts';
import { AskDialog, DesignationDialog, PasteDialog } from './dialogs/DeviceDialogs';
import { NumberingDialog } from './dialogs/NumberingDialog';
import { PageDialog } from './dialogs/PageDialog';
import { ProjectDialog, type ProjectDialogResult } from './dialogs/ProjectDialog';
import { projectCommands, retrySubmit } from './dialogs/projectCommands';
import { ConfirmDialog, TextPrompt } from './dialogs/SmallDialogs';
import {
  ContinuationDialog,
  PotentialChoiceDialog,
  PotentialManagerDialog,
} from './dialogs/WiringDialogs';
import { StructureDialog } from './dialogs/StructureDialog';
import { SymbolEditorDialog } from './symbolEditor/SymbolEditorDialog';
import { TemplatesDialog } from './dialogs/TemplatesDialog';
import { TourHost } from './tour/TourHost';
import { ClipboardStore } from './clipboard/ClipboardStore';
import { DocumentAdapter } from './document/DocumentAdapter';
import type {
  DropPoint,
  EditorCallbacks,
  EditorController,
  PlacementRequest,
} from './editor/EditorController';
import { EditorSurface } from './editor/EditorSurface';
import { describeError } from './errors';
import { applyPropertyEdit, type DesignationFlowUi } from './flows/designationFlows';
import { DeviceNavigator } from './panels/DeviceNavigator';
import { LayerPanel } from './panels/LayerPanel';
import { Navigator, type NavSelection } from './panels/Navigator';
import { PropertyPanel } from './panels/PropertyPanel';
import { RuleCheckArea } from './ruleCheck/RuleCheckArea';
import { QualityHost } from './quality/QualityHost';
import { qualityUi } from './quality/qualityUi';
import type { TranslationJump } from './translations/navigation';
import { languageLabel } from './translations/languages';
import {
  hasTargetLanguages,
  nameWithLanguage,
  outputDocument,
  outputReportPages,
  type OutputDocument,
} from './translations/outputDocument';
import { OutputLanguageDialog } from './translations/OutputLanguageDialog';
import { TranslationsHost } from './translations/TranslationsHost';
import { StaleErrorsContext } from './ui/staleError';
import { checkProject, resolveJump } from './ruleCheck/ruleCheckView';
import { StatusBar } from './panels/StatusBar';
import { SymbolLibraryPanel, type AssignTarget } from './panels/SymbolLibraryPanel';
import { Toolbar } from './panels/Toolbar';
import { CatalogStore } from './symbols/CatalogStore';
import { projectHasOtherVersion } from './symbols/projectVariant';
import { ContextMenu, type ContextMenuItem } from './ui/ContextMenu';
import { PanelTabs } from './ui/PanelTabs';
import { useLatest } from './ui/useLatest';
import { useStableHandlers } from './ui/useStableHandlers';
import { focusArea, focusCanvas } from './ui/areas';
import { ShortcutsDialog } from './panels/ShortcutsDialog';
import { useProjectState, useSettingsChanged } from './useProjectState';
import { adjacentPage } from './navigation/adjacentPage';
import {
  guardMenuCommands,
  menuTarget,
  subscribeMenuTargets,
  TargetMenuDefaults,
} from './navigation/menuTargets';
import { useSchematicPageKeys, type PageDirection } from './navigation/pageKeys';
import { ArticleHost } from './articles/ArticleHost';
import { DeviceInsertDialog, type DeviceChoice } from './deviceInsert/DeviceInsertDialog';
import { articleTarget } from './deviceInsert/articleTarget';
import { functionLabel } from './deviceInsert/functionSteps';
import {
  newDeviceRequest,
  remainingRequest,
  singleRequest,
  type FlowContext,
} from './deviceInsert/placementFlow';
import { ExchangeHost } from './exchange/ExchangeHost';
import { ImageHost } from './images/ImageHost';
import { requestReplaceImage } from './images/imageRequests';
import { LibraryHost } from './libraries/LibraryHost';
import { importUserLibrary } from './libraries/libraryImport';
import { MacroWorkshopHost } from './macros/MacroWorkshopHost';
import { requestOutput, type OutputHostProps } from './output/outputHost';
import { PrintHost } from './print/PrintHost';
import { PageTabsBar } from './tabs/PageTabsBar';
import { TemplateEditorHost } from './templateEditor/TemplateEditorHost';
import { freshReportPages } from './exchange/freshReportPages';
import { withPiecewisePdf } from './exchange/piecewisePdf';
import { articleConflictNotice } from './articles/clipboardNotice';
import { openProjectArticles, openSuggest, openSwap } from './articles/articlesUi';
import { ownersFromSelection } from './articles/ownersFromSelection';
import { ReportWindow, hasReportApi } from './reports/ReportWindow';
import { ReportDefinitionsWindow } from './reports/ReportDefinitionsWindow';
import { ReportPageViewer } from './reports/ReportPageViewer';
import { ReportTemplateEditor } from './reports/ReportTemplateEditor';
import { ReportTree, definitionTitle } from './reports/ReportTree';
import { ReportPageService } from './reports/ReportPageService';
import {
  buildReportPagesPdfRequest,
  buildTemplatePreviewTable,
  type ReportInput,
} from './reports/reportPipeline';
import { SearchPanel } from './search/SearchPanel';
import { CableWindow } from './terminals/CableWindow';
import type { PlcPlacement } from './editor/plcPlacement';
import { runSteps as runTransaction } from './editor/stripPlacement';
import type { PlcTransaction } from './plc/NewModuleDialog';
import { PlcExchangeDialog, type PlcExchangeKind } from './plc/exchange/PlcExchangeDialog';
import { PlcNavigator } from './plc/PlcNavigator';
import { PlcSymbolDialog } from './plc/PlcSymbolDialog';
import { PlcWindow, type PlcWindowFocus } from './plc/PlcWindow';
import { CabinetWindow, type CabinetWindowFocus } from './cabinet/CabinetWindow';
import { exportCabinetPlanPdf } from './reports/cabinetPlanExport';
import { LayoutPageDialog } from './cabinet/LayoutPageDialog';
import { assignableObject, placementQuestion, symbolDefinitionOf } from './plc/plcWindowLogic';
import { CreateMacroDialog } from './macros/CreateMacroDialog';
import { MacroLibraryDialog, type MacroPlacementChoice } from './macros/MacroLibraryDialog';
import { drawMacro } from './macros/macroPreview';
import { PluginPanel } from './plugins/PluginPanel';
import { PluginPrompts } from './plugins/PluginPrompts';
import { PluginsWindow } from './plugins/PluginsWindow';
import { ScriptsWindow } from './plugins/ScriptsWindow';
import { usePlugins } from './plugins/usePlugins';
import { TerminalCableNavigator } from './terminals/TerminalCableNavigator';
import { TerminalStripWindow } from './terminals/TerminalStripWindow';
import {
  AdoptTerminalsDialog,
  AssignCoresDialog,
  CableDefinitionDialog,
  PlaceTerminalDialog,
} from './terminals/ToolDialogs';
import { CableTypesDialog, TerminalTypesDialog } from './terminals/TypeDialogs';

export interface AppProps {
  readonly api: EcadRendererApiM3 & OutputHostProps['api'];
}

type Dialog =
  | {
      readonly type: 'structure';
      readonly node: StructureNode | null;
      readonly aspect: StructureAspect;
      readonly parentId: EntityId | null;
    }
  | { readonly type: 'page'; readonly pageId: EntityId }
  // M14: Gerät einfügen
  | { readonly type: 'insertDevice' }
  | { readonly type: 'project' }
  // M11: Makros
  | { readonly type: 'createMacro'; readonly objectIds: readonly EntityId[] }
  | { readonly type: 'macroLibrary' }
  // M11: Erweiterungen und Skripte
  | { readonly type: 'plugins' }
  | { readonly type: 'scripts' }
  | { readonly type: 'symbolEditor' }
  | { readonly type: 'templates' }
  // M6 T11: Berichte
  | { readonly type: 'reportDefinitions' }
  | { readonly type: 'reportTemplates' }
  | { readonly type: 'potentialChoice' }
  | { readonly type: 'continuation' }
  | { readonly type: 'potentials' }
  // M10: Sprachwahl vor Exporten ohne eigenen Dialog
  | {
      readonly type: 'outputLanguage';
      readonly title: string;
      readonly run: (language: string) => void;
    }
  | { readonly type: 'numbering' }
  // M5 T10: Klemmen und Kabel
  | { readonly type: 'strips'; readonly stripId: EntityId | null }
  | { readonly type: 'terminalTypes' }
  | { readonly type: 'cables'; readonly cableId: EntityId | null }
  | { readonly type: 'cableTypes' }
  | { readonly type: 'placeTerminal' }
  | { readonly type: 'cableDefinition' }
  | { readonly type: 'assignCores'; readonly wireIds: readonly EntityId[] }
  | { readonly type: 'adoptTerminals'; readonly objectIds: readonly EntityId[] }
  | { readonly type: 'confirm'; readonly message: string; readonly action: () => void }
  | { readonly type: 'text'; readonly resolve: (text: string | null) => void }
  | {
      readonly type: 'designation';
      readonly initial: string;
      readonly onSubmit: (text: string) => void;
    }
  | {
      readonly type: 'ask';
      readonly title: string;
      readonly message: string;
      readonly testId: string;
      readonly yesLabel: string;
      readonly resolve: (yes: boolean) => void;
    }
  // M8 T8: Schaltschrankaufbau
  | { readonly type: 'cabinet'; readonly focus?: CabinetWindowFocus | undefined }
  | { readonly type: 'cabinetPage' }
  // M7 T8: SPS und Bus
  | { readonly type: 'plc'; readonly focus?: PlcWindowFocus | undefined }
  | {
      readonly type: 'plcPlace';
      readonly source: SymbolSource;
      readonly moduleId: EntityId | null;
      /** Ablagepunkt beim Ziehen aus der Bibliothek: nach der Rückfrage dort absetzen. */
      readonly at?: DropPoint | undefined;
    }
  | { readonly type: 'plcAssign'; readonly objectId: EntityId }
  | {
      readonly type: 'paste';
      readonly defaultMode: PasteDesignationMode;
      readonly resolve: (mode: PasteDesignationMode | null) => void;
    };

/** Gilt nur im Projekt, in dem der Artikel gewählt wurde. */
interface PendingDevice {
  readonly projectId: string;
  readonly choice: DeviceChoice;
}

type LeftTab = 'pages' | 'devices' | 'library' | 'terminals' | 'plc';

const noopSubscribe = () => () => undefined;
const editorKeys = new WeakMap<object, number>();
const emptyKey = {};
let editorKeyCounter = 0;

interface Message {
  readonly text: string;
  readonly kind: 'error' | 'info';
}

const EDITABLE_COMMANDS: Partial<Record<EditorMenuCommand, string>> = {
  undo: 'undo',
  redo: 'redo',
  delete: 'delete',
  selectAll: 'selectAll',
  cut: 'cut',
  copy: 'copy',
  paste: 'paste',
};

/** Ab so vielen Objekten im Projekt kündigt die Regelprüfung sich an. */
const SlowCheckObjects = 10_000;
/** Lässt dem Fenster Zeit, die Ankündigung zu zeichnen. */
const PaintDelayMs = 50;
/** Ab so vielen gewählten Objekten folgt das Eigenschaftenfenster zeitversetzt. */
const LargeSelection = 20;

function isTextInputFocused(): boolean {
  const active = document.activeElement;
  return (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLElement && active.isContentEditable)
  );
}

/** Arbeitsfenster: Werkzeugleiste, Seitenbaum, Zeichenfläche, Layer-Panel, Statusleiste, Dialoge. */
export function App({ api: windowApi }: AppProps) {
  // Große Berichts-PDFs gehen in Stücken an Main.
  const api = useMemo(() => withPiecewisePdf(windowApi), [windowApi]);
  // M15: Teile mit eigenem Abonnement schweigen, solange ein Ziel Vorrang hat (navigation/menuTargets.ts).
  const hostApi = useMemo(() => guardMenuCommands(api), [api]);
  const { t, i18n } = useTranslation();
  const project = useProjectState(api);
  const [controller, setController] = useState<EditorController | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  /** M7: SPS-Austausch; liegt über dem Fenster „SPS und Bus“ und lässt es offen. */
  const [plcExchange, setPlcExchange] = useState<PlcExchangeKind | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [tourRequested, setTourRequested] = useState(false);
  const [leftTab, setLeftTab] = useState<LeftTab>('pages');
  const [libraryFocus, setLibraryFocus] = useState(0);
  const [assignTarget, setAssignTarget] = useState<AssignTarget | null>(null);
  /** M14: Artikel ohne zeichenbare Funktionen; das nächste Symbol aus der Bibliothek wird sein Gerät. */
  const [pendingDevice, setPendingDevice] = useState<PendingDevice | null>(null);
  /** Kontextmenü der Zeichenfläche; `targets` = Auswahlliste „Querverweis folgen“ (mehrere Ziele). */
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    targets?: readonly CrossReferenceTarget[];
  } | null>(null);
  /** Ergebnis der letzten Regelprüfung (Meldungsfenster sichtbar, solange gesetzt). */
  const [ruleCheck, setRuleCheck] = useState<{
    readonly evaluation: RuleCheckEvaluation;
    /** Geprüfter Zustand (unveränderlich): ein anderer Zustand = Prüfung veraltet. */
    readonly checked: DocumentState;
  } | null>(null);
  const [ruleSelection, setRuleSelection] = useState<{
    readonly key: string;
    /** Nächstes Ziel beim wiederholten Sprung (mehrere Ziele werden reihum angesprungen). */
    readonly nextTarget: number;
  } | null>(null);
  const [ruleCodeFilter, setRuleCodeFilter] = useState<{
    readonly code: RuleCode | null;
    readonly signal: number;
  }>({ code: null, signal: 0 });
  /** Letzte Bezeichnung einer Unterbrechungsstelle (Vorschlag beim nächsten Setzen). */
  const [lastContinuation, setLastContinuation] = useState('');
  /** M6: geöffnete Berichtsseite (nur lesen) und Suchen/Ersetzen-Panel. */
  const [viewer, setViewer] = useState<{
    readonly definitionId: EntityId;
    readonly index: number;
  } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFocus, setSearchFocus] = useState(0);
  const catalogStore = useMemo(() => new CatalogStore(), []);
  const clipboard = useMemo(
    () => new ClipboardStore((windowApi as Partial<Pick<EcadRendererApiM15, 'images'>>).images),
    [windowApi],
  );
  const clipboardPayload = useSyncExternalStore(clipboard.subscribe, clipboard.getSnapshot);

  const describe = useCallback(
    (error: EcadError): string =>
      describeError(
        (key, params) => (params === undefined ? i18n.t(key) : i18n.t(key, params)),
        (key) => i18n.exists(key),
        error,
      ),
    [i18n],
  );
  const describeRef = useLatest(describe);
  const tRef = useLatest(t);

  const adapter = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs -- die Rückrufe laufen erst nach dem Rendern
      new DocumentAdapter({
        api: api.document,
        onError: (error, kind) => {
          const text = describeRef.current(error);
          setMessage({
            text: kind === 'sync' ? `${tRef.current('feedback.resync')} ${text}` : text,
            kind: 'error',
          });
        },
        log: (text, context) => {
          api.log.write('warn', text, context);
        },
      }),
    [api, describeRef, tRef],
  );
  useEffect(() => {
    adapter.start();
    return () => {
      adapter.dispose();
    };
  }, [adapter]);

  const state = useSyncExternalStore(adapter.subscribe, () => adapter.state);
  // M12: Listen, Berichtsbaum und Nebenfenster folgen nicht jedem Zwischenschritt einer Transaktion.
  const settled = useSyncExternalStore(adapter.subscribe, () => adapter.settledState);
  /** Für die Listen: eine eigene Aufgabe nach dem Loslassen, damit keine Aufgabe das Fenster lange anhält. */
  const listState = useDeferredValue(settled);
  // Netze für die Nebenfenster: nicht bei jedem Schritt des Ziehens neu berechnen.
  const connectivity = useMemo(
    () => (settled === null ? null : adapter.connectivity),
    [adapter, settled],
  );

  const [autoConnect, setAutoConnect] = useState<boolean>(AutoConnectDefault);
  const onSettings = useCallback(
    (settings: AppSettings) => {
      void i18n.changeLanguage(settings.language);
      setAutoConnect(settings.autoConnect);
    },
    [i18n],
  );
  useSettingsChanged(api, onSettings);
  useEffect(() => {
    controller?.setAutoConnect(autoConnect);
  }, [controller, autoConnect]);

  const open = project.status === 'open';
  const projectInfo = open ? project.info : null;
  const projectName = projectInfo?.name ?? null;

  // --- Kontext für die Szene (Projektname, Sprache, Übersetzer) ---------------------------
  const contextRef = useLatest({ projectInfo, i18n });
  // M10: Rückgängig/Wiederholen vergleichen Name und Beschreibung mit dem gesperrten Stand.
  useEffect(() => {
    adapter.setProjectTexts(() => contextRef.current.projectInfo);
  }, [adapter, contextRef]);
  // M6: Berichtsseiten (Seitensatz) werden entprellt neu berechnet; Blattzählung der Schaltplanseiten.
  const reportPages = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs -- die Rückrufe laufen erst nach dem Rendern
      new ReportPageService({
        source: adapter.settledSource,
        getContext: () => ({
          projectInfo: contextRef.current.projectInfo,
          language: contextRef.current.i18n.language === 'en' ? 'en' : 'de',
        }),
        onError: (cause) => {
          api.log.write('error', 'report pages failed', { cause: String(cause) });
        },
      }),
    [adapter, api, contextRef],
  );
  useEffect(() => {
    reportPages.start();
    return () => {
      reportPages.dispose();
    };
  }, [reportPages]);
  const pageSnapshot = useSyncExternalStore(reportPages.subscribe, reportPages.getSnapshot);
  // W3: Berichtsseiten nur bei offener Ansicht sofort nachrechnen, sonst im Leerlauf.
  const [reportsExpanded, setReportsExpanded] = useState(true);
  const reportTreeVisible = reportsExpanded && leftTab === 'pages';
  const reportViewOpen =
    viewer !== null || dialog?.type === 'reportTemplates' || dialog?.type === 'reportDefinitions';
  useEffect(() => {
    reportPages.setDemand('tree', reportTreeVisible);
  }, [reportPages, reportTreeVisible]);
  useEffect(() => {
    reportPages.setDemand('view', reportViewOpen);
  }, [reportPages, reportViewOpen]);
  const getContext = useCallback(
    () => ({
      projectInfo: contextRef.current.projectInfo,
      translate: (key: string) => contextRef.current.i18n.t(key),
      language: contextRef.current.i18n.language === 'en' ? ('en' as const) : ('de' as const),
      pageNumbering: (pageId: EntityId) => reportPages.numberingOfPage(pageId),
    }),
    [contextRef, reportPages],
  );
  useEffect(() => {
    controller?.refresh();
  }, [controller, projectInfo?.name, projectInfo?.description, i18n.language]);
  useEffect(() => {
    reportPages.refresh(true);
  }, [reportPages, projectInfo?.name, projectInfo?.description, i18n.language]);
  // Blattnummern können sich durch Berichtsseiten ändern: Seite neu zeichnen.
  useEffect(() => {
    controller?.refresh();
  }, [controller, pageSnapshot.revision]);

  const showError = useCallback(
    (error: EcadError) => {
      setMessage({ text: describeRef.current(error), kind: 'error' });
    },
    [describeRef],
  );

  const askYesNo = useCallback(
    (title: string, message: string, testId: string, yesLabel: string) =>
      new Promise<boolean>((resolve) => {
        setDialog({ type: 'ask', title, message, testId, yesLabel, resolve });
      }),
    [],
  );

  const flowUi = useMemo<DesignationFlowUi>(
    () => ({
      askAssign: (label) =>
        askYesNo(
          tRef.current('devices.assignTitle'),
          tRef.current('devices.assignMessage', { device: label }),
          'assign-dialog',
          tRef.current('devices.assignYes'),
        ),
      askCreate: (codes) =>
        askYesNo(
          tRef.current('devices.createStructureTitle'),
          tRef.current('devices.createStructureMessage', { codes: codes.join(' ') }),
          'create-structure-dialog',
          tRef.current('devices.createStructureYes'),
        ),
      showError,
      labelOfDevice: (docState, deviceId) => {
        const device = docState.devices.get(deviceId);
        return device === undefined
          ? ''
          : createStateDesignationFormatter(docState)(device, { mode: 'full' });
      },
    }),
    [askYesNo, showError, tRef],
  );

  const applyEdit = useCallback(
    (target: PropertyTarget, edits: readonly PropertyEdit[]) => {
      void applyPropertyEdit(adapter, target, edits, flowUi);
    },
    [adapter, flowUi],
  );

  const showLibrary = useCallback(() => {
    setLeftTab('library');
    setLibraryFocus((n) => n + 1);
  }, []);

  // --- M14: Gerät einfügen, freie Funktionen setzen --------------------------------------------
  const flow = useMemo<FlowContext>(
    () => ({
      getState: () => adapter.state,
      catalog: catalogStore.catalog,
      label: (step) => functionLabel(step, tRef.current),
      onFinished: (undrawable) => {
        setMessage({
          text:
            undrawable === 0
              ? tRef.current('deviceInsert.noneFree')
              : tRef.current('deviceInsert.undrawable', { count: undrawable }),
          kind: 'info',
        });
      },
      onNotFree: () => {
        setMessage({ text: tRef.current('deviceInsert.notFree'), kind: 'error' });
      },
    }),
    [adapter, catalogStore, tRef],
  );
  /** Geräte gibt es nur auf elektrischen Seiten; sonst sagt eine Meldung das. */
  const onDevicePage = useCallback((): boolean => {
    if (controller === null || controller.pageId === null) return false;
    if (controller.discipline === 'electrical') return true;
    setMessage({ text: tRef.current('deviceInsert.electricalOnly'), kind: 'error' });
    return false;
  }, [controller, tRef]);
  const hangRequest = useCallback(
    (request: PlacementRequest | null): void => {
      if (request === null) return;
      setMessage(null);
      setPendingDevice(null);
      setAssignTarget(null);
      focusCanvas();
      controller?.startPlacement(request);
    },
    [controller],
  );
  const activePending =
    pendingDevice !== null && pendingDevice.projectId === projectInfo?.projectId
      ? pendingDevice.choice
      : null;
  /** Selbst gewähltes Symbol zum Artikel; `null` mit Meldung, wenn es kein eigenes Gerät bildet. */
  const pendingRequest = useCallback(
    (choice: DeviceChoice, source: SymbolSource): PlacementRequest | null => {
      const state = adapter.state;
      const definition = state === null ? undefined : symbolDefinitionOf(state, source);
      if (state === null || definition === undefined || !onDevicePage()) return null;
      if (
        !FunctionDefinitions[definition.functionKind].requiresDevice ||
        placementQuestion(state, source, null) !== null
      ) {
        setMessage({ text: tRef.current('deviceInsert.symbolWithoutDevice'), kind: 'error' });
        return null;
      }
      return {
        source,
        device: { type: 'new' },
        article: choice.article,
        sequence: { label: null, count: 1, next: () => null },
      };
    },
    [adapter, onDevicePage, tRef],
  );
  const pendingRef = useLatest(activePending);
  const dropRef = useLatest({ controller, onDevicePage, pendingRequest });

  const callbacks = useMemo<EditorCallbacks>(
    () => ({
      promptText: () =>
        new Promise<string | null>((resolve) => {
          setDialog({ type: 'text', resolve });
        }),
      onError: showError,
      choosePasteMode: (defaultMode) =>
        new Promise<PasteDesignationMode | null>((resolve) => {
          setDialog({ type: 'paste', defaultMode, resolve });
        }),
      onSymbolPlaced: (event) => {
        setAssignTarget(null);
        setPendingDevice(null);
        if (event.needsDesignation) {
          setDialog({
            type: 'designation',
            initial: '',
            onSubmit: (text) => {
              setDialog(null);
              applyEdit({ type: 'objects', ids: [event.objectId] }, [
                { key: 'device.designation', value: text },
              ]);
            },
          });
        }
      },
      onContextMenu: (position) => {
        setContextMenu(position);
      },
      onFunctionDropped: ({ deviceId, key }, at) => {
        if (!dropRef.current.onDevicePage()) return;
        const request = singleRequest(flow, deviceId, key);
        if (request === null) return;
        setMessage(null);
        dropRef.current.controller?.placeOnce(request, at);
      },
      onSymbolDropped: (source, at) => {
        const docState = adapter.state;
        if (pendingRef.current !== null) {
          const request = dropRef.current.pendingRequest(pendingRef.current, source);
          if (request !== null) dropRef.current.controller?.placeOnce(request, at);
          return true;
        }
        const question = docState === null ? null : placementQuestion(docState, source, null);
        if (question === null) return false;
        setDialog({ type: 'plcPlace', source, at, ...question });
        return true;
      },
      onShowLibrary: showLibrary,
      onOpenCabinet: ({ surfaceId }) => {
        setDialog({ type: 'cabinet', focus: { surfaceId } });
      },
      onPasted: (before, payload) => {
        const text = articleConflictNotice(before, payload, (key, params) =>
          tRef.current(key, params ?? {}),
        );
        if (text !== null) setMessage({ text, kind: 'info' });
      },
      onTabLimit: () => {
        setMessage({
          text: tRef.current('tabs.limit', { max: PageTabLimits.maxTabs }),
          kind: 'info',
        });
      },
      onWiringNotices: (notices) => {
        const text = notices
          .map((n) => tRef.current(`wiring.notice.${n.kind}`, { count: n.count }))
          .join(' ');
        setMessage({ text, kind: 'info' });
      },
      onCableDefinitionPlaced: (event) => {
        setMessage({
          text: tRef.current('cables.assignedFeedback', {
            assigned: event.assigned,
            crossed: event.crossed,
          }),
          kind: 'info',
        });
      },
    }),
    [adapter, showError, applyEdit, showLibrary, tRef, flow, dropRef, pendingRef],
  );

  const startPlacement = useCallback(
    (source: SymbolSource, device: DeviceAssignment | 'auto' = 'auto') => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      // M12 (ADR 0014): das Projekt setzt seine eigene Fassung.
      if (projectHasOtherVersion(adapter.state, source)) {
        setMessage({ text: tRef.current('symbolLibrary.otherVersionPlaced'), kind: 'info' });
      }
      // M7: SPS-Symbole erst einer Baugruppe und einem Kanal zuordnen
      const question =
        adapter.state === null || (controller?.pageId ?? null) === null
          ? null
          : placementQuestion(
              adapter.state,
              source,
              device !== 'auto' && device.type === 'existing' ? device.deviceId : null,
            );
      if (question !== null) {
        controller?.cancel();
        setDialog({ type: 'plcPlace', source, ...question });
        return;
      }
      controller?.startPlacement({ source, device });
    },
    [adapter, controller, tRef],
  );

  const importLibrary = useCallback(async () => {
    // M15 T9: dauerhaft in den Benutzerordner (ADR 0097), mit Rückfrage vor dem Ersetzen.
    const result = await importUserLibrary(
      (windowApi as Partial<EcadRendererApiM15>).userLibraries,
    );
    if (!result.ok) {
      if (result.error.code !== 'CANCELLED') showError(result.error);
      return;
    }
    setMessage({
      text: tRef.current('symbolLibrary.imported', { name: result.value.name.de }),
      kind: 'info',
    });
  }, [windowApi, showError, tRef]);

  const exportLibrary = useCallback(async () => {
    const current = adapter.state;
    if (current === null) return;
    const symbols = [...current.projectSymbols.values()].filter(
      (symbol) => symbol.libraryId === 'project',
    );
    const all = symbols;
    if (all.length === 0) {
      setMessage({ text: tRef.current('symbolLibrary.noProjectSymbols'), kind: 'info' });
      return;
    }
    const grid = all[0]?.connectionGrid ?? 250;
    if (all.some((symbol) => symbol.connectionGrid !== grid)) {
      setMessage({ text: tRef.current('symbolLibrary.mixedGrids'), kind: 'error' });
      return;
    }
    const file: SymbolLibraryFile = {
      format: SymbolLibraryFormat.id,
      formatVersion: SymbolLibraryFormat.version,
      libraryId: 'user.project-symbols',
      version: '1.0.0',
      name: { de: 'Projektsymbole', en: 'Project symbols' },
      // eigene Werke des Anwenders: keine Lizenz vorgeben (Pflichtfeld → neutraler Verweis)
      license: 'LicenseRef-User-Defined',
      connectionGrid: grid,
      categories: [
        {
          id: 'project',
          parentId: null,
          name: { de: 'Projektsymbole', en: 'Project symbols' },
          sortOrder: 0,
        },
      ],
      symbols: all.map((symbol) => ({ ...symbol.definition, categoryId: 'project' })),
    };
    const result = await api.symbolLibrary.exportLibrary({ file });
    if (!result.ok) {
      if (result.error.code !== 'CANCELLED') showError(result.error);
      return;
    }
    setMessage({ text: tRef.current('symbolLibrary.exported'), kind: 'info' });
  }, [adapter, api, showError, tRef]);

  const updateSymbolsFromLibrary = useCallback(() => {
    const current = adapter.state;
    if (current === null) return;
    const updates = [];
    for (const symbol of current.projectSymbols.values()) {
      if (symbol.libraryId === 'project') continue;
      const info = catalogStore.catalog.libraries().find((l) => l.libraryId === symbol.libraryId);
      const definition = catalogStore.catalog.getSymbol(symbol.libraryId, symbol.definition.key);
      if (info === undefined || definition === undefined) continue;
      if (definition.revision > symbol.definition.revision) {
        updates.push({
          projectSymbolId: symbol.id,
          libraryVersion: info.version,
          connectionGrid: info.connectionGrid,
          definition,
        });
      }
    }
    if (updates.length === 0) {
      setMessage({ text: tRef.current('symbolLibrary.upToDate'), kind: 'info' });
      return;
    }
    const result = adapter.execute(updateProjectSymbolsFromLibrary(updates));
    if (!result.ok) showError(result.error);
    else {
      setMessage({
        text: tRef.current('symbolLibrary.updated', { count: updates.length }),
        kind: 'info',
      });
    }
  }, [adapter, catalogStore, showError, tRef]);

  // --- Menü: Befehle ausführen und Zustand melden -----------------------------------------
  const closeDialog = useCallback(() => {
    setDialog(null);
  }, []);

  const exportNetlist = useCallback(async (): Promise<void> => {
    const docState = adapter.state;
    const connectivity = adapter.connectivity;
    if (docState === null || connectivity === null) return;
    const file = buildNetlist({
      state: docState,
      connectivity,
      formatDevice: createDeviceDesignationFormatter(
        docState.structureNodes,
        docState.settings.designationStyle,
      ),
    });
    const result = await api.netlist.exportNetlist({
      file,
      suggestedName: contextRef.current.projectInfo?.name ?? '',
    });
    if (result.ok) {
      setMessage({ text: tRef.current('netlist.exported'), kind: 'info' });
    } else if (result.error.code !== 'CANCELLED') {
      showError(result.error);
    }
  }, [api, adapter, contextRef, tRef, showError]);

  // --- M11: Erweiterungen und Skripte ----------------------------------------------------
  const plugins = usePlugins({
    api,
    adapter,
    controller,
    projectInfo,
    describe,
    showError,
    onTable: () => {
      setDialog((current) =>
        current?.type === 'plugins' || current?.type === 'scripts' ? null : current,
      );
    },
  });

  // --- Regelprüfung (Meldungsfenster) ----------------------------------------------------
  /**
   * Menü „Querverweis folgen“: ein Ziel → Sprung; mehrere → Auswahlliste mit den Zieltexten über der
   * Zeichenfläche (das Hauptmenü kennt die Ziele nicht).
   */
  const followCrossReferenceOfSelection = useCallback((): void => {
    if (controller === null) return;
    const targets = controller.crossReferenceTargetsOfSelection();
    const [first] = targets;
    if (first === undefined) return;
    if (targets.length === 1) {
      controller.followCrossReference(first);
      return;
    }
    const canvas = document.querySelector('[data-testid=overlay-canvas]');
    const rect = canvas?.getBoundingClientRect();
    setContextMenu({
      x: rect === undefined ? 200 : rect.left + rect.width / 2,
      y: rect === undefined ? 200 : rect.top + rect.height / 3,
      targets,
    });
  }, [controller]);

  /** M10: Hat das Projekt Zielsprachen, vor dem Export die Sprache wählen. */
  const withOutputLanguage = useCallback(
    (title: string, run: (choice: string | null) => void): void => {
      if (hasTargetLanguages(adapter.state) && contextRef.current.projectInfo !== null) {
        setDialog({ type: 'outputLanguage', title, run });
      } else run(null);
    },
    [adapter, contextRef],
  );

  /** M10: Projektstand, Projektdaten und Übersetzer in der Ausgabesprache. */
  const exportInput = useCallback(
    (state: DocumentState, choice: string | null) => {
      const { projectInfo, i18n: current } = contextRef.current;
      const output = outputDocument(
        state,
        projectInfo,
        choice,
        current.language === 'en' ? 'en' : 'de',
      );
      const fixed = output.code === null ? current : current.getFixedT(output.language);
      const translate = (key: string): string =>
        typeof fixed === 'function' ? fixed(key) : fixed.t(key);
      return { output, translate };
    },
    [contextRef],
  );

  /** Erfolgsmeldung mit Ausgabesprache. */
  const exportedText = useCallback(
    (message: string, code: string | null): string =>
      code === null
        ? message
        : tRef.current('translations.output.done', {
            message,
            language: languageLabel(code, contextRef.current.i18n.language),
          }),
    [contextRef, tRef],
  );

  /** P2: alle Berichtsseiten des Projekts als PDF (Seitensatz, Lesezeichen je Bericht). */
  const writeReportPagesPdf = useCallback(
    async (choice: string | null): Promise<void> => {
      const current = adapter.state;
      const connectivity = adapter.connectivity;
      const unavailable = (): void => {
        setMessage({ text: tRef.current('reportPages.exportUnavailable'), kind: 'error' });
      };
      if (current === null || connectivity === null || !hasReportApi(api)) {
        unavailable();
        return;
      }
      const { output, translate } = exportInput(current, choice);
      const set =
        output.code === null
          ? reportPages.ensureFresh().set
          : outputReportPages(output, connectivity);
      if (set === null) {
        unavailable();
        return;
      }
      const request = buildReportPagesPdfRequest(
        {
          state: output.state,
          projectInfo: output.projectInfo,
          language: output.language,
          textLanguage: output.textLanguage,
          translate,
        },
        set,
        (id) => {
          const definition = output.state.reportDefinitions.get(id);
          return definition === undefined ? id : definitionTitle(definition, translate);
        },
        translate('reportPages.pdfTitle'),
      );
      if (request === null) {
        unavailable();
        return;
      }
      const result = await api.reports.exportPdf({
        ...request,
        suggestedName: nameWithLanguage(request.suggestedName, output.code),
      });
      if (result.ok) {
        setMessage({
          text: exportedText(tRef.current('reportPages.exported'), output.code),
          kind: 'info',
        });
      } else if (result.error.code !== 'CANCELLED') {
        showError(result.error);
      }
    },
    [adapter, api, reportPages, tRef, showError, exportInput, exportedText],
  );
  const exportReportPagesPdfRef = useLatest(() => {
    withOutputLanguage(tRef.current('reportPages.pdfTitle'), (choice) => {
      void writeReportPagesPdf(choice);
    });
  });

  /** M8 T9: Aufbauplan als PDF. */
  const writeCabinetPlan = useCallback(
    async (choice: string | null): Promise<void> => {
      const current = adapter.state;
      if (current === null || !hasReportApi(api)) return;
      const { output, translate } = exportInput(current, choice);
      await exportCabinetPlanPdf({
        reports: {
          exportPdf: (request) =>
            api.reports.exportPdf({
              ...request,
              suggestedName: nameWithLanguage(request.suggestedName, output.code),
            }),
        },
        state: output.state,
        projectInfo: output.projectInfo,
        language: output.language,
        textLanguage: output.textLanguage,
        t: translate,
        onMessage: (message) => {
          setMessage(
            message.kind === 'info'
              ? { ...message, text: exportedText(message.text, output.code) }
              : message,
          );
        },
        onError: showError,
      });
    },
    [adapter, api, showError, exportInput, exportedText],
  );
  const exportCabinetPlanRef = useLatest(() => {
    withOutputLanguage(tRef.current('reports.cabinetPlan.title'), (choice) => {
      void writeCabinetPlan(choice);
    });
  });

  const checkNow = useCallback(
    (code: RuleCode | null): void => {
      const docState = adapter.state;
      // immer aktuelles Verbindungsmodell des Adapters, nicht neu berechnen
      const connectivity = adapter.connectivity;
      if (docState === null || connectivity === null) return;
      setRuleCheck({ evaluation: checkProject(docState, connectivity), checked: docState });
      setRuleSelection(null);
      setRuleCodeFilter((prev) => ({ code, signal: prev.signal + 1 }));
      controller?.setRuleMarker(null);
    },
    [adapter, controller],
  );

  const checkPending = useRef<number | null>(null);
  useEffect(
    () => () => {
      window.clearTimeout(checkPending.current ?? undefined);
    },
    [],
  );
  /**
   * Bei großen Projekten hält die Prüfung das Fenster spürbar an: erst „Prüfung läuft“ zeichnen, dann
   * rechnen.
   */
  const runRuleCheck = useCallback(
    (code: RuleCode | null = null): void => {
      if ((adapter.state?.pageObjects.size ?? 0) <= SlowCheckObjects) {
        checkNow(code);
        return;
      }
      const text = tRef.current('ruleCheck.running');
      setMessage({ text, kind: 'info' });
      window.clearTimeout(checkPending.current ?? undefined);
      checkPending.current = window.setTimeout(() => {
        checkNow(code);
        setMessage((current) => (current?.text === text ? null : current));
      }, PaintDelayMs);
    },
    [adapter, checkNow, tRef],
  );

  /** Nach Ausnahmen oder Einstellungen: Ergebnis auffrischen, Filter und Auswahl behalten. */
  const refreshRuleCheck = useCallback((): void => {
    const docState = adapter.state;
    const connectivity = adapter.connectivity;
    if (docState === null || connectivity === null) return;
    setRuleCheck((current) =>
      current === null || current.checked === docState
        ? current
        : { evaluation: checkProject(docState, connectivity), checked: docState },
    );
  }, [adapter]);

  const closeRuleCheck = useCallback(() => {
    setRuleCheck(null);
    setRuleSelection(null);
    controller?.setRuleMarker(null);
  }, [controller]);

  const jumpToRuleMessage = useCallback(
    (message: RuleMessage): void => {
      const docState = adapter.state;
      if (docState === null) return;
      const targetIndex =
        ruleSelection?.key === message.key
          ? ruleSelection.nextTarget % Math.max(1, message.targets.length)
          : 0;
      setRuleSelection({ key: message.key, nextTarget: targetIndex + 1 });
      const jump = resolveJump(docState, message, targetIndex);
      if (jump === null) {
        const projectWide = message.targets.every((target) => target.type === 'project');
        setMessage({
          text: tRef.current(`ruleCheck.panel.${projectWide ? 'projectWide' : 'targetGone'}`),
          kind: 'info',
        });
        return;
      }
      if (jump.type === 'page') {
        controller?.setRuleMarker(null);
        controller?.setPage(jump.pageId);
        return;
      }
      if (jump.type === 'article') {
        controller?.setRuleMarker(null);
        openProjectArticles(jump.articleId);
        return;
      }
      if (jump.type === 'cabinet') {
        controller?.setRuleMarker(null);
        setDialog({ type: 'cabinet', focus: { surfaceId: jump.surfaceId, part: jump.part } });
        return;
      }
      if (jump.type === 'potential') {
        controller?.setRuleMarker(null);
        setDialog({ type: 'potentials' });
        return;
      }
      if (controller === null) return;
      const center = controller.revealObject(jump.pageId, jump.objectId, jump.point);
      if (jump.highlightNet) {
        controller.highlightNet({ objectId: jump.objectId, connectionId: jump.connectionId });
      } else {
        controller.clearNetHighlight();
      }
      controller.setRuleMarker(
        center === null ? null : { pageId: jump.pageId, point: center, severity: message.severity },
      );
    },
    [adapter, controller, ruleSelection, tRef],
  );

  // M13: Bild auf/ab und die Menüeinträge wirken wie ein Klick im Seitenbaum.
  const turnPage = useCallback(
    (direction: PageDirection) => {
      const next = adjacentPage(adapter.state, controller?.pageId ?? null, direction);
      if (next === null) return;
      controller?.setPage(next);
      focusCanvas();
    },
    [adapter, controller],
  );
  useSchematicPageKeys(turnPage);

  useEffect(
    () =>
      api.document.onMenuCommand(({ command }) => {
        // M12: wirkt auch über einem Dialog, ohne ihn zu ersetzen.
        if (command === 'showShortcuts') {
          setShortcutsOpen(true);
          return;
        }
        if (command === 'nextArea' || command === 'previousArea') {
          // Im Dialog bleibt der Fokus festgehalten.
          if (document.querySelector('[role="dialog"]') === null) {
            focusArea(command === 'nextArea' ? 1 : -1);
          }
          return;
        }
        if (isTextInputFocused()) {
          const native = EDITABLE_COMMANDS[command];
          if (native !== undefined) {
            // Menü-Kürzel (Strg+Z, Entf …) greifen auch in Textfeldern: nativ ausführen.
            // eslint-disable-next-line @typescript-eslint/no-deprecated -- einzige Möglichkeit für Undo in Eingabefeldern
            document.execCommand(native);
            return;
          }
        }
        // M15: Ein angemeldetes Ziel (Werkstatt) nimmt alle übrigen Befehle; das Projekt sieht sie nicht.
        const target = menuTarget();
        if (target !== null) {
          target.handle(command);
          return;
        }
        // M15: Das Ziel ging eben, das Menü wusste es noch nicht: Gemeint war Speichern, auch über einem Dialog.
        if (command === 'save') {
          void api.project.save().then((result) => {
            if (!result.ok && result.error.code !== 'CANCELLED') showError(result.error);
          });
          return;
        }
        if (document.querySelector('[role="dialog"]') !== null) return;
        switch (command) {
          case 'showTour':
            setTourRequested(true);
            break;
          case 'undo':
            controller?.undo();
            break;
          case 'redo':
            controller?.redo();
            break;
          case 'delete':
            controller?.deleteSelection();
            break;
          case 'selectAll':
            controller?.selectAll();
            break;
          case 'zoomToFit':
            controller?.zoomToFit();
            break;
          case 'zoomIn':
            controller?.zoomStep(1);
            break;
          case 'zoomOut':
            controller?.zoomStep(-1);
            break;
          case 'toggleGrid':
            controller?.toggleGrid();
            break;
          case 'toggleSnap':
            controller?.toggleSnap();
            break;
          case 'projectProperties':
            if (adapter.state !== null) setDialog({ type: 'project' });
            break;
          case 'pageProperties': {
            const pageId = controller?.pageId;
            if (pageId !== null && pageId !== undefined) setDialog({ type: 'page', pageId });
            break;
          }
          case 'cut':
            controller?.cut();
            break;
          case 'copy':
            controller?.copy();
            break;
          case 'paste':
            controller?.startPaste();
            break;
          case 'duplicate':
            controller?.duplicateSelection();
            break;
          case 'rotate':
            controller?.transformSelection('rotate');
            break;
          case 'mirrorHorizontal':
            controller?.transformSelection('mirrorHorizontal');
            break;
          case 'mirrorVertical':
            controller?.transformSelection('mirrorVertical');
            break;
          case 'placeSymbol':
            showLibrary();
            break;
          case 'properties':
            document
              .querySelector<HTMLElement>(
                '[data-testid="property-panel"] input, [data-testid="property-panel"] select',
              )
              ?.focus();
            break;
          case 'renumberDevices': {
            const ids = new Set<EntityId>();
            const docState = adapter.state;
            for (const id of controller?.getSelectionIds() ?? []) {
              const object = docState?.pageObjects.get(id);
              if (object?.kind === 'symbol' && object.deviceId !== null) ids.add(object.deviceId);
            }
            if (ids.size > 0) {
              const result = adapter.execute(renumberDevices([...ids]));
              if (!result.ok) showError(result.error);
            }
            break;
          }
          case 'symbolEditor':
            if (adapter.state !== null) setDialog({ type: 'symbolEditor' });
            break;
          case 'importSymbolLibrary':
            void importLibrary();
            break;
          case 'exportSymbolLibrary':
            void exportLibrary();
            break;
          case 'updateSymbolsFromLibrary':
            updateSymbolsFromLibrary();
            break;
          case 'drawWire':
            controller?.setTool('wire');
            break;
          case 'placePotentialConnector':
            if (adapter.state !== null && (controller?.pageId ?? null) !== null) {
              setDialog({ type: 'potentialChoice' });
            }
            break;
          case 'placeContinuation':
            if (adapter.state !== null && (controller?.pageId ?? null) !== null) {
              setDialog({ type: 'continuation' });
            }
            break;
          case 'managePotentials':
            if (adapter.state !== null) setDialog({ type: 'potentials' });
            break;
          case 'rerouteWires':
            controller?.rerouteSelection();
            break;
          case 'highlightNet':
            controller?.highlightNetOfSelection();
            break;
          case 'toggleWireColors':
            controller?.toggleWireColors();
            break;
          case 'followCrossReference':
            followCrossReferenceOfSelection();
            break;
          case 'navigateBack':
            controller?.navigateBack();
            break;
          case 'navigateForward':
            controller?.navigateForward();
            break;
          case 'exportNetlist':
            void exportNetlist();
            break;
          case 'numberWires':
            if (adapter.state !== null) setDialog({ type: 'numbering' });
            break;
          case 'checkProject':
            runRuleCheck();
            break;
          // M10: QualityHost und TranslationsHost abonnieren diese Befehle selbst.
          case 'ruleSettings':
          case 'manageRevisions':
          case 'manageTranslations':
            break;
          // M5 T10: Klemmen und Kabel
          case 'manageTerminalStrips':
            if (adapter.state !== null) setDialog({ type: 'strips', stripId: null });
            break;
          case 'manageTerminalTypes':
            if (adapter.state !== null) setDialog({ type: 'terminalTypes' });
            break;
          case 'manageCables':
            if (adapter.state !== null) setDialog({ type: 'cables', cableId: null });
            break;
          case 'manageCableTypes':
            if (adapter.state !== null) setDialog({ type: 'cableTypes' });
            break;
          // M11: Makros
          case 'createMacro': {
            const objectIds = controller?.getSelectionIds() ?? [];
            if (adapter.state !== null && objectIds.length > 0) {
              setDialog({ type: 'createMacro', objectIds });
            }
            break;
          }
          case 'manageMacros':
            if (adapter.state !== null && controller !== null && controller.pageId !== null) {
              controller.cancel();
              setDialog({ type: 'macroLibrary' });
            }
            break;
          case 'managePlugins':
            if (adapter.state !== null) setDialog({ type: 'plugins' });
            break;
          case 'manageScripts':
            if (adapter.state !== null) setDialog({ type: 'scripts' });
            break;
          // M8 T8: Schaltschrankaufbau
          case 'manageCabinets':
            if (adapter.state !== null) setDialog({ type: 'cabinet' });
            break;
          case 'createCabinetLayoutPage':
            if (adapter.state !== null) setDialog({ type: 'cabinetPage' });
            break;
          // M8 T9: alle Seiten der Art `cabinetLayout` als PDF
          case 'exportCabinetPlanPdf':
            exportCabinetPlanRef.current();
            break;
          // M7 T8: SPS und Bus
          case 'managePlc':
            if (adapter.state !== null) setDialog({ type: 'plc' });
            break;
          case 'assignPlcChannel': {
            if (adapter.state === null) break;
            const objectId = assignableObject(adapter.state, controller?.getSelectionIds() ?? []);
            if (objectId === null) {
              setMessage({ text: tRef.current('plc.assign.selectOne'), kind: 'info' });
            } else setDialog({ type: 'plcAssign', objectId });
            break;
          }
          case 'exportPlc':
          case 'importPlc':
            if (adapter.state !== null) {
              setPlcExchange(command === 'exportPlc' ? 'export' : 'import');
            }
            break;
          case 'placeTerminal':
            if (adapter.state !== null && (controller?.pageId ?? null) !== null) {
              setDialog({ type: 'placeTerminal' });
            }
            break;
          case 'placeCableDefinition':
            if (adapter.state !== null && (controller?.pageId ?? null) !== null) {
              setDialog({ type: 'cableDefinition' });
            }
            break;
          case 'assignCableCores': {
            const wireIds = controller?.selectionInfo().wireIds ?? [];
            if (wireIds.length > 0) setDialog({ type: 'assignCores', wireIds });
            break;
          }
          // M6 T11: Berichte, Suchen/Ersetzen
          case 'manageReportDefinitions':
            if (adapter.state !== null) setDialog({ type: 'reportDefinitions' });
            break;
          case 'manageReportTemplates':
            if (adapter.state !== null) setDialog({ type: 'reportTemplates' });
            break;
          case 'createDefaultReports':
            if (adapter.state !== null) {
              const failure = adapter.execute(
                reportDefinitionCommandFactories.createDefaultDefinitions(),
              );
              if (!failure.ok) showError(failure.error);
            }
            break;
          case 'findReplace':
            if (adapter.state !== null) {
              setSearchOpen(true);
              setSearchFocus((n) => n + 1);
            }
            break;
          case 'exportReportPagesPdf':
            exportReportPagesPdfRef.current();
            break;
          // M6 T10: Fenster der Artikelverwaltung (renderer/articles) abonnieren diese Befehle selbst.
          case 'manageArticleLibrary':
          case 'importArticles':
          case 'manageProjectArticles':
          case 'updateArticlesFromLibrary':
            break;
          // Das Fenster öffnet der `ArticleHost`; ohne Auswahl sagt eine Meldung, was fehlt.
          case 'assignArticles':
            if (
              adapter.state !== null &&
              ownersFromSelection(adapter.state, controller?.getSelectionIds() ?? []).length === 0
            ) {
              setMessage({ text: tRef.current('deviceInsert.selectForAssign'), kind: 'info' });
            }
            break;
          // M14: Das Menü ist nur bei passender Auswahl aktiv; sein Zustand kann aber kurz veraltet sein.
          case 'suggestArticle':
          case 'swapArticle': {
            if (adapter.state === null) break;
            const target = articleTarget(adapter.state, controller?.getSelectionIds() ?? []);
            if (command === 'suggestArticle' && target?.canSuggest === true) {
              openSuggest(target.deviceId);
            } else if (command === 'swapArticle' && target?.canSwap === true) {
              openSwap(target.deviceId);
            } else {
              setMessage({ text: tRef.current('deviceInsert.selectOneDevice'), kind: 'info' });
            }
            break;
          }
          case 'insertDevice':
            if (adapter.state !== null && onDevicePage()) {
              controller?.cancel();
              setDialog({ type: 'insertDevice' });
            }
            break;
          // M5 T11: das Berichtsfenster abonniert diese Befehle selbst (ReportWindow).
          case 'showReports':
          case 'exportReportPdf':
          case 'exportReportCsv':
            break;
          // M9: Import und Export (renderer/exchange) abonnieren diese Befehle selbst.
          case 'exportProjectPdf':
          case 'exportPages':
          case 'importDxf':
          case 'exportLabels':
          case 'importLabels':
          case 'exportProjectJson':
          case 'importProjectJson':
            break;
          case 'previousPage':
            turnPage(-1);
            break;
          case 'nextPage':
            turnPage(1);
            break;
          // M15: Die Hosts übernehmen selbst (output/outputHost.ts).
          case 'print':
          case 'insertImage':
            // Ohne Seite gibt es nichts zu drucken und nichts, worauf ein Bild käme.
            if ((controller?.pageId ?? null) !== null) requestOutput({ type: command });
            break;
          case 'nextTab':
          case 'previousTab':
          case 'closeTab':
          case 'manageSymbolLibraries':
            requestOutput({ type: command });
            break;
          case 'deleteAndCloseWires':
            controller?.deleteAndClose();
            break;
          case 'resetText':
            controller?.resetSelectedText();
            break;
          case 'resetAllTexts':
            controller?.resetSelectionTexts();
            break;
        }
      }),
    [
      api,
      adapter,
      controller,
      exportReportPagesPdfRef,
      exportCabinetPlanRef,
      tRef,
      showLibrary,
      showError,
      importLibrary,
      exportLibrary,
      updateSymbolsFromLibrary,
      exportNetlist,
      runRuleCheck,
      followCrossReferenceOfSelection,
      turnPage,
      onDevicePage,
    ],
  );

  const lastMenuState = useRef('');
  useEffect(() => {
    const publish = (): void => {
      const editor = adapter.editor;
      const status = controller?.getStatus();
      const info = controller?.selectionInfo();
      const target = articleTarget(adapter.state, controller?.getSelectionIds() ?? []);
      const next: EditorMenuState = {
        canUndo: editor?.canUndo() ?? false,
        canRedo: editor?.canRedo() ?? false,
        undoLabelKey: editor?.undoLabelKey() ?? null,
        redoLabelKey: editor?.redoLabelKey() ?? null,
        hasSelection: (status?.selectionCount ?? 0) > 0,
        gridVisible: status?.gridVisible ?? true,
        snapEnabled: status?.snapEnabled ?? true,
        canPaste: clipboard.get() !== null,
        canTransform: info?.transformable ?? false,
        hasDeviceSelection: info?.hasDevice ?? false,
        hasWireSelection: (info?.wireIds.length ?? 0) > 0,
        wireColorsVisible: status?.wireColors ?? false,
        canFollowCrossReference: (info?.crossReferenceTargets.length ?? 0) > 0,
        canNavigateBack: status?.canNavigateBack ?? false,
        canNavigateForward: status?.canNavigateForward ?? false,
        electricalPage: controller === null ? true : controller.discipline === 'electrical',
        canGoToPreviousPage: adjacentPage(adapter.state, controller?.pageId ?? null, -1) !== null,
        canGoToNextPage: adjacentPage(adapter.state, controller?.pageId ?? null, 1) !== null,
        canCloseWires: status?.canCloseWires ?? false,
        canResetText: status?.canResetText ?? false,
        canResetAllTexts: status?.canResetAllTexts ?? false,
        canSuggestArticle: target?.canSuggest ?? false,
        canSwapArticle: target?.canSwap ?? false,
      };
      // M15: Solange ein Ziel oben liegt, folgen die Menüpunkte ihm.
      const override = menuTarget();
      const published: EditorMenuState = {
        ...next,
        ...(override === null ? {} : { ...TargetMenuDefaults, ...override.menuState?.() }),
        hasPage: (controller?.pageId ?? null) !== null,
        menuTarget: override !== null,
      };
      // Main verwirft den Menüzustand bei jedem Sitzungswechsel: neuer Editor = neu senden.
      let editorKey = editorKeys.get(editor ?? emptyKey);
      if (editorKey === undefined) {
        editorKey = ++editorKeyCounter;
        editorKeys.set(editor ?? emptyKey, editorKey);
      }
      const json = `${String(editorKey)}:${JSON.stringify(published)}`;
      if (json === lastMenuState.current) return;
      lastMenuState.current = json;
      api.document.sendMenuState(published);
    };
    let offTarget: (() => void) | undefined;
    const retarget = (): void => {
      offTarget?.();
      offTarget = menuTarget()?.subscribe?.(publish);
      publish();
    };
    retarget();
    const offTargets = subscribeMenuTargets(retarget);
    const offAdapter = adapter.subscribe(publish);
    const offStatus = controller?.subscribeStatus(publish);
    const offClipboard = clipboard.subscribe(publish);
    return () => {
      offAdapter();
      offStatus?.();
      offClipboard();
      offTargets();
      offTarget?.();
    };
  }, [api, adapter, controller, clipboard]);

  // --- Befehle der Oberfläche -------------------------------------------------------------
  const execute = useCallback(
    (command: Command): EcadError | null => {
      const result = adapter.execute(command);
      return result.ok ? null : result.error;
    },
    [adapter],
  );
  const run = useCallback(
    (command: Command) => {
      const failure = execute(command);
      if (failure !== null) showError(failure);
    },
    [execute, showError],
  );
  const executeResult = useCallback(
    (command: Command): EcadResult<ChangeSet> => adapter.execute(command),
    [adapter],
  );
  /**
   * Mehrere Schritte als EIN Undo-Schritt; jeder Schritt sieht das ChangeSet des vorigen (für neue IDs).
   * Fehler → Rücknahme aller Schritte.
   */
  const runSteps = useCallback(
    (
      labelKey: string,
      steps: readonly ((previous: ChangeSet | null) => Command)[],
    ): EcadError | null => {
      const tx = adapter.beginTransaction(labelKey);
      if (!tx.ok) return tx.error;
      let previous: ChangeSet | null = null;
      for (const step of steps) {
        const result = tx.value.execute(step(previous));
        if (!result.ok) {
          tx.value.rollback();
          return result.error;
        }
        previous = result.value;
      }
      const committed = tx.value.commit();
      return committed.ok ? null : committed.error;
    },
    [adapter],
  );
  const plcTransaction = useCallback<PlcTransaction>(
    (labelKey, steps) => runTransaction(adapter, labelKey, steps),
    [adapter],
  );
  const executeAll = useCallback(
    (labelKey: string, commands: readonly Command[]): EcadError | null =>
      runSteps(
        labelKey,
        commands.map((command) => () => command),
      ),
    [runSteps],
  );

  // Review M3 M6: nur die hier benötigten Felder abonnieren (Zeiger/Zoom nur in der Statusleiste).
  const subscribeStatus = controller?.subscribeStatus ?? noopSubscribe;
  const tool = useSyncExternalStore(
    subscribeStatus,
    () => controller?.getStatus().tool ?? 'select',
  );
  const gridVisible = useSyncExternalStore(
    subscribeStatus,
    () => controller?.getStatus().gridVisible ?? true,
  );
  const snapEnabled = useSyncExternalStore(
    subscribeStatus,
    () => controller?.getStatus().snapEnabled ?? true,
  );
  const ruleMarker = useSyncExternalStore(
    subscribeStatus,
    () => controller?.getStatus().ruleMarker ?? null,
  );
  const currentPageId = useSyncExternalStore(
    subscribeStatus,
    () => controller?.getStatus().pageId ?? null,
  );
  const selectionRevision = useSyncExternalStore(
    subscribeStatus,
    () => controller?.getStatus().selectionRevision ?? 0,
  );
  const linePresetKey = useSyncExternalStore(
    subscribeStatus,
    () => controller?.getStatus().linePreset?.key ?? null,
  );
  /** M11: Fachrichtung der angezeigten Seite (Werkzeuge und Bibliothek richten sich danach). */
  const discipline =
    state === null || currentPageId === null
      ? ('electrical' as const)
      : getPageDiscipline(state, currentPageId);
  const linePresets = useMemo(
    () => LinePresets.filter((p) => p.discipline === discipline),
    [discipline],
  );
  const openCreateMacro = (): void => {
    const objectIds = controller?.getSelectionIds() ?? [];
    if (objectIds.length > 0) setDialog({ type: 'createMacro', objectIds });
  };
  const startMacro = (choice: MacroPlacementChoice): void => {
    setDialog(null);
    if (projectInfo === null) return;
    const drawn = drawMacro(choice.macro, choice.values, {
      projectInfo,
      translate: (key) => t(key),
      language: i18n.language === 'en' ? 'en' : 'de',
    });
    if (!drawn.ok) {
      showError(drawn.error);
      return;
    }
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setMessage(null);
    controller?.startMacroPlacement({ ...choice, ghost: drawn.value.commands });
  };
  /** Struktur neuer Leisten/Kabel = Struktur der aktuellen Seite. */
  const newDevice = useMemo<NewOwnerDeviceInput>(() => {
    const page = currentPageId === null ? undefined : state?.pages.get(currentPageId);
    return {
      functionNodeId: page?.functionNodeId ?? null,
      locationNodeId: page?.locationNodeId ?? null,
    };
  }, [state, currentPageId]);
  const propertyTarget = useMemo<PropertyTarget | null>(() => {
    const ids = controller?.getSelectionIds() ?? [];
    if (ids.length > 0) return { type: 'objects', ids };
    return currentPageId === null ? null : { type: 'page', id: currentPageId };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selectionRevision zählt Auswahländerungen
  }, [controller, selectionRevision, currentPageId]);

  // --- Betriebsmittel (Navigator) ---------------------------------------------------------
  const labelOf = useCallback(
    (deviceId: EntityId): string => {
      return state === null ? '' : flowUi.labelOfDevice(state, deviceId);
    },
    [state, flowUi],
  );
  const onNewDevice = (): void => {
    if (state === null) return;
    const page = currentPageId === null ? undefined : state.pages.get(currentPageId);
    const result = adapter.execute(
      createDevice({
        functionNodeId: page?.functionNodeId ?? null,
        locationNodeId: page?.locationNodeId ?? null,
        productCode: '',
        description: '',
        properties: {},
      }),
    );
    const designate = (changeSet: ChangeSet): void => {
      const created = changeSet.changes.find((c) => c.kind === 'device');
      if (created === undefined) return;
      setDialog({
        type: 'designation',
        initial: '',
        onSubmit: (text) => {
          setDialog(null);
          applyEdit({ type: 'device', id: created.id }, [
            { key: 'device.designation', value: text },
          ]);
        },
      });
    };
    if (result.ok) {
      designate(result.value);
      return;
    }
    showError(result.error);
    // Wird das Anlegen nach „Neue Revision“ nachgeholt, folgt dieselbe Rückfrage.
    adapter.afterUnblock((value) => {
      designate(value as ChangeSet);
    });
  };
  const onRenameDevice = (deviceId: EntityId): void => {
    setDialog({
      type: 'designation',
      initial: labelOf(deviceId),
      onSubmit: (text) => {
        setDialog(null);
        applyEdit({ type: 'device', id: deviceId }, [{ key: 'device.designation', value: text }]);
      },
    });
  };
  const onDeleteDevice = (deviceId: EntityId): void => {
    setDialog({
      type: 'confirm',
      message: t('devices.confirmDelete', { name: labelOf(deviceId) }),
      action: () => {
        run(deleteDevices([deviceId]));
      },
    });
  };
  const onPlaceRepresentation = (deviceId: EntityId): void => {
    setPendingDevice(null);
    setAssignTarget({ deviceId, label: labelOf(deviceId) });
    showLibrary();
  };

  /** M15: Kontextmenü eines einzelnen Bilds. */
  const replaceImageItems = (): ContextMenuItem[] => {
    const [id, more] = controller?.getSelectionIds() ?? [];
    if (id === undefined || more !== undefined) return [];
    if (adapter.state?.pageObjects.get(id)?.kind !== 'image') return [];
    return [
      {
        id: 'replaceImage',
        label: t('images.replace'),
        onSelect: () => {
          requestReplaceImage(id);
        },
      },
    ];
  };

  /** Berichtsseiten für Exporte und Druck, vollständig berechnet. */
  const computeOutputReportPages = (
    output: OutputDocument,
  ): ReportPageSet | null | Promise<ReportPageSet | null> => {
    // Ohne Sprachwahl der Dienst der App, sonst die Seiten der Sprachsicht.
    if (output.code !== null) {
      const { connectivity } = adapter;
      return connectivity === null ? null : outputReportPages(output, connectivity);
    }
    // In Stücken, damit das Fenster bei vielen Blättern nicht steht.
    return freshReportPages(reportPages);
  };

  const contextItems = (): ContextMenuItem[] => {
    const info = controller?.selectionInfo();
    const has = (info?.count ?? 0) > 0;
    return [
      ...crossReferenceContextItems(info?.crossReferenceTargets ?? []),
      { id: 'cut', label: t('menu.edit.cut'), disabled: !has, onSelect: () => controller?.cut() },
      {
        id: 'copy',
        label: t('menu.edit.copy'),
        disabled: !has,
        onSelect: () => controller?.copy(),
      },
      {
        id: 'paste',
        label: t('menu.edit.paste'),
        disabled: clipboardPayload === null,
        onSelect: () => controller?.startPaste(),
      },
      {
        id: 'duplicate',
        label: t('menu.edit.duplicate'),
        disabled: !has,
        onSelect: () => controller?.duplicateSelection(),
      },
      ...replaceImageItems(),
      {
        id: 'rotate',
        label: t('menu.edit.rotate'),
        separator: true,
        disabled: info?.transformable !== true,
        onSelect: () => controller?.transformSelection('rotate'),
      },
      {
        id: 'mirrorHorizontal',
        label: t('menu.edit.mirrorHorizontal'),
        disabled: info?.transformable !== true,
        onSelect: () => controller?.transformSelection('mirrorHorizontal'),
      },
      {
        id: 'mirrorVertical',
        label: t('menu.edit.mirrorVertical'),
        disabled: info?.transformable !== true,
        onSelect: () => controller?.transformSelection('mirrorVertical'),
      },
      {
        id: 'delete',
        label: t('menu.edit.delete'),
        separator: true,
        disabled: !has,
        onSelect: () => controller?.deleteSelectedObjects(),
      },
      {
        id: 'deleteAndClose',
        label: t('menu.edit.deleteAndClose'),
        disabled: controller?.canCloseWires() !== true,
        onSelect: () => controller?.deleteAndClose(),
      },
      ...textContextItems(),
      {
        id: 'createMacro',
        label: t('menu.edit.createMacro'),
        separator: true,
        disabled: !has,
        onSelect: openCreateMacro,
      },
      ...wiringContextItems(),
    ];
  };

  /** M13: Texte zurücksetzen (Text unter dem Zeiger bzw. alle Texte der Auswahl). */
  const textContextItems = (): ContextMenuItem[] => {
    const items: ContextMenuItem[] = [];
    if ((controller?.selectedText ?? null) !== null) {
      items.push({
        id: 'resetText',
        label: t('menu.edit.resetText'),
        disabled: controller?.canResetText() !== true,
        onSelect: () => controller?.resetSelectedText(),
      });
    }
    if (items.length > 0 || controller?.canResetAllTexts() === true) {
      items.push({
        id: 'resetAllTexts',
        label: t('menu.edit.resetAllTexts'),
        disabled: controller?.canResetAllTexts() !== true,
        onSelect: () => controller?.resetSelectionTexts(),
      });
    }
    const [first, ...rest] = items;
    return first === undefined ? [] : [{ ...first, separator: true }, ...rest];
  };

  /** „Querverweis folgen“: ein Eintrag je Ziel (Zieltext), mit Trennlinie zum Rest des Menüs. */
  const crossReferenceContextItems = (
    targets: readonly CrossReferenceTarget[],
  ): ContextMenuItem[] => [
    ...targets.map((target, index) => ({
      id: `followCrossReference-${String(index)}`,
      label:
        targets.length === 1
          ? t('menu.edit.followCrossReference')
          : t('crossReferences.followTarget', { target: target.text }),
      onSelect: () => controller?.followCrossReference(target),
    })),
    // M15: dasselbe Ziel in einem neuen Reiter.
    ...targets.map((target, index) => ({
      id: `openCrossReferenceInNewTab-${String(index)}`,
      label: targets.length === 1 ? t('tabs.openInNew') : `${t('tabs.openInNew')}: ${target.text}`,
      onSelect: () => controller?.followCrossReference(target, true),
    })),
  ];

  const wiringContextItems = (): ContextMenuItem[] => {
    const info = controller?.selectionInfo();
    const items: ContextMenuItem[] = [];
    const electrical = discipline === 'electrical';
    if ((info?.wireIds.length ?? 0) > 0) {
      linePresets.forEach((preset, index) => {
        items.push({
          id: `linePreset-${preset.key}`,
          label: `${t('linePresets.label')}: ${t(`linePresets.${preset.key}`)}`,
          separator: index === 0,
          onSelect: () => controller?.setLinePreset(preset.key),
        });
      });
    }
    if ((info?.wireIds.length ?? 0) > 0) {
      items.push({
        id: 'rerouteWires',
        label: t('menu.edit.rerouteWires'),
        separator: true,
        onSelect: () => controller?.rerouteSelection(),
      });
    }
    if (electrical && (info?.count ?? 0) > 0) {
      items.push({
        id: 'highlightNet',
        label: t('menu.view.highlightNet'),
        separator: items.length === 0,
        onSelect: () => controller?.highlightNetOfSelection(),
      });
    }
    if (electrical && (info?.wireIds.length ?? 0) > 0) {
      items.push({
        id: 'numberWires',
        label: t('menu.tools.numberWires'),
        onSelect: () => {
          setDialog({ type: 'numbering' });
        },
      });
      items.push({
        id: 'removeWireNumbers',
        label: t('commands.removeWireNumbers'),
        onSelect: () => controller?.removeWireNumbersOfSelection(),
      });
    }
    if (electrical && (info?.wireIds.length ?? 0) > 0) {
      const wireIds = info?.wireIds ?? [];
      items.push({
        id: 'assignCableCores',
        label: t('menu.edit.assignCableCores'),
        onSelect: () => {
          setDialog({ type: 'assignCores', wireIds });
        },
      });
    }
    const plcObject =
      state === null ? null : assignableObject(state, controller?.getSelectionIds() ?? []);
    if (plcObject !== null) {
      items.push({
        id: 'assignPlcChannel',
        label: t('menu.edit.assignPlcChannel'),
        separator: true,
        onSelect: () => {
          setDialog({ type: 'plcAssign', objectId: plcObject });
        },
      });
    }
    if ((info?.looseTerminalIds.length ?? 0) > 0) {
      const objectIds = info?.looseTerminalIds ?? [];
      items.push({
        id: 'adoptLooseTerminals',
        label: t('commands.adoptLooseTerminals'),
        separator: true,
        onSelect: () => {
          setDialog({ type: 'adoptTerminals', objectIds });
        },
      });
    }
    if ((info?.junctionIds.length ?? 0) > 0) {
      (['auto', 'dot', 'plain'] as const).forEach((style, index) => {
        items.push({
          id: `junctionStyle-${style}`,
          label: t(`inspector.option.junctionStyle.${style}`),
          separator: index === 0,
          onSelect: () => controller?.setJunctionStyle(style),
        });
      });
    }
    return items;
  };

  const structureContext = (selection: NavSelection) => {
    if (selection === null || state === null) return { functionNodeId: null, locationNodeId: null };
    if (selection.type === 'structure') {
      return selection.aspect === 'function'
        ? { functionNodeId: selection.id, locationNodeId: null }
        : { functionNodeId: null, locationNodeId: selection.id };
    }
    const page = state.pages.get(selection.id);
    return {
      functionNodeId: page?.functionNodeId ?? null,
      locationNodeId: page?.locationNodeId ?? null,
    };
  };

  const onNewPage = (selection: NavSelection): void => {
    const result = adapter.execute(createPage(structureContext(selection)));
    if (!result.ok) {
      showError(result.error);
      return;
    }
    const created = result.value.changes.find((c) => c.kind === 'page');
    if (created !== undefined) controller?.setPage(created.id);
  };

  const onDelete = (selection: NavSelection): void => {
    if (selection === null || state === null) return;
    if (selection.type === 'page') {
      const page = state.pages.get(selection.id);
      if (page === undefined) return;
      setDialog({
        type: 'confirm',
        message: t('navigator.confirmDeletePage', {
          name: page.title === '' ? String(page.number) : page.title,
        }),
        action: () => {
          run(deletePage(selection.id));
        },
      });
    } else {
      const node = state.structureNodes.get(selection.id);
      if (node === undefined) return;
      setDialog({
        type: 'confirm',
        message: t('navigator.confirmDeleteNode', { name: node.code }),
        action: () => {
          run(deleteStructureNode(selection.id));
        },
      });
    }
  };

  const onEdit = (selection: NavSelection): void => {
    if (selection === null || state === null) return;
    if (selection.type === 'page') {
      setDialog({ type: 'page', pageId: selection.id });
    } else {
      const node = state.structureNodes.get(selection.id);
      if (node !== undefined) {
        setDialog({ type: 'structure', node, aspect: node.aspect, parentId: node.parentId });
      }
    }
  };

  const onUpdateLayer = (id: EntityId, patch: Partial<Layer>): void => {
    run(updateLayer(id, patch));
  };
  const onCreateLayer = (): void => {
    if (state === null) return;
    run(
      createLayer({
        name: t('layerPanel.newName', { number: state.layers.size + 1 }),
        color: '#2a9d8f',
      }),
    );
  };

  const projectRetry = useRef(false);
  const submitProject = async (result: ProjectDialogResult): Promise<EcadError | null> => {
    if (state === null || projectInfo === null) return null;
    if (result.name !== projectInfo.name || result.description !== projectInfo.description) {
      // M10: Name und Beschreibung stehen im Schriftfeld und sind wie das Dokument geschützt.
      const allowed = adapter.checkProjectInfoChange(() => {
        // Der Dialog bleibt offen, bis das Nachholen wirklich gelungen ist.
        projectRetry.current = true;
        retrySubmit(() => submitProject(result), showError);
      });
      if (!allowed.ok) return allowed.error;
      const updated = await api.project.updateInfo({
        name: result.name,
        description: result.description,
      });
      if (!updated.ok) return updated.error;
    }
    const commands = projectCommands(state, result);
    if (commands.length > 0) {
      const tx = adapter.beginTransaction('commands.editProjectProperties');
      if (!tx.ok) return tx.error;
      for (const command of commands) {
        const step = tx.value.execute(command);
        if (!step.ok) {
          tx.value.rollback();
          return step.error;
        }
      }
      const committed = tx.value.commit();
      if (!committed.ok) return committed.error;
    }
    setDialog(null);
    return null;
  };

  // --- Dialoge ----------------------------------------------------------------------------
  const language = i18n.language === 'en' ? ('en' as const) : ('de' as const);
  /** Sprung zur Darstellung aus einem Fenster: Fenster schließen, Seite wechseln, auswählen. */
  const reveal = (pageId: EntityId, objectId: EntityId): void => {
    setDialog(null);
    controller?.revealObject(pageId, objectId);
  };
  const templateFiles =
    (api as { readonly reportTemplates?: EcadReportTemplateApi }).reportTemplates ?? null;
  /** Vorschau des Vorlagen-Editors: Tabelle der Art mit der Entwurfsvorlage (ohne Seitenlayout). */
  const previewTemplateTable = (template: ReportTemplateBody) => {
    const connectivity = adapter.connectivity;
    if (state === null || connectivity === null) return null;
    const input: ReportInput = {
      state,
      connectivity,
      projectInfo,
      language,
      translate: (key) => i18n.t(key),
      pageOrder: reportPages.order ?? undefined,
    };
    try {
      return buildTemplatePreviewTable(input, template);
    } catch (cause) {
      api.log.write('warn', 'template preview failed', { cause: String(cause) });
      return null;
    }
  };
  /** Sprung zu einem Suchtreffer: Seite öffnen und Objekt auswählen. */
  const jumpToHit = (hit: ProjectSearchHit): void => {
    if (hit.pageId === null) return;
    if (hit.objectId !== null) controller?.revealObject(hit.pageId, hit.objectId);
    else controller?.setPage(hit.pageId);
  };
  /** M10: Sprung aus dem Übersetzungsmanager zur Fundstelle. */
  const jumpToTranslation = (jump: TranslationJump): void => {
    switch (jump.type) {
      case 'object':
        controller?.revealObject(jump.pageId, jump.objectId);
        break;
      case 'page':
        controller?.setPage(jump.pageId);
        break;
      case 'article':
        openProjectArticles(jump.articleId);
        break;
      case 'potential':
        setDialog({ type: 'potentials' });
        break;
      case 'cableTypes':
        setDialog({ type: 'cableTypes' });
        break;
      case 'terminalTypes':
        setDialog({ type: 'terminalTypes' });
        break;
      case 'terminalStrip':
        setDialog({ type: 'strips', stripId: jump.stripId });
        break;
      case 'plcModule':
        setDialog({ type: 'plc', focus: { type: 'module', id: jump.moduleId } });
        break;
      case 'cabinet': {
        const surface = [...(state?.cabinetSurfaces.values() ?? [])].find(
          (s) => s.cabinetId === jump.cabinetId,
        );
        setDialog({
          type: 'cabinet',
          focus: surface === undefined ? undefined : { surfaceId: surface.id },
        });
        break;
      }
      case 'reports':
        setDialog({ type: 'reportDefinitions' });
        break;
      case 'projectProperties':
        setDialog({ type: 'project' });
        break;
      case 'revisions':
        qualityUi.openRevisions();
        break;
    }
  };
  const renderDialog = () => {
    if (dialog === null) return null;
    switch (dialog.type) {
      case 'confirm':
        return (
          <ConfirmDialog
            message={dialog.message}
            onCancel={closeDialog}
            onConfirm={() => {
              dialog.action();
              setDialog(null);
            }}
          />
        );
      case 'text':
        return (
          <TextPrompt
            onCancel={() => {
              dialog.resolve(null);
              setDialog(null);
            }}
            onSubmit={(text) => {
              dialog.resolve(text);
              setDialog(null);
            }}
          />
        );
      case 'outputLanguage':
        return state === null || projectInfo === null ? null : (
          <OutputLanguageDialog
            title={dialog.title}
            state={state}
            projectInfo={projectInfo}
            onSubmit={(choice) => {
              setDialog(null);
              dialog.run(choice);
            }}
            onClose={closeDialog}
          />
        );
      case 'designation':
        return (
          <DesignationDialog
            initial={dialog.initial}
            onCancel={closeDialog}
            onSubmit={dialog.onSubmit}
          />
        );
      case 'ask':
        return (
          <AskDialog
            title={dialog.title}
            message={dialog.message}
            testId={dialog.testId}
            yesLabel={dialog.yesLabel}
            onYes={() => {
              dialog.resolve(true);
              setDialog(null);
            }}
            onNo={() => {
              dialog.resolve(false);
              setDialog(null);
            }}
          />
        );
      case 'paste':
        return (
          <PasteDialog
            defaultMode={dialog.defaultMode}
            onCancel={() => {
              dialog.resolve(null);
              setDialog(null);
            }}
            onChoose={(mode) => {
              dialog.resolve(mode);
              setDialog(null);
            }}
          />
        );
      case 'structure':
        if (state === null) return null;
        return (
          <StructureDialog
            state={state}
            node={dialog.node}
            initialAspect={dialog.aspect}
            initialParentId={dialog.parentId}
            describe={describe}
            onClose={closeDialog}
            onSubmit={(input) => {
              const failure = execute(
                dialog.node === null
                  ? createStructureNode({
                      aspect: input.aspect,
                      parentId: input.parentId,
                      code: input.code,
                      description: input.description,
                    })
                  : updateStructureNode(dialog.node.id, {
                      code: input.code,
                      description: input.description,
                    }),
              );
              if (failure === null) setDialog(null);
              return failure;
            }}
          />
        );
      case 'page': {
        const page: Page | undefined = state?.pages.get(dialog.pageId);
        if (state === null || page === undefined) return null;
        return (
          <PageDialog
            state={state}
            page={page}
            describe={describe}
            onClose={closeDialog}
            onSubmit={(patch) => {
              const failure = execute(updatePage(page.id, patch));
              if (failure === null) setDialog(null);
              return failure;
            }}
          />
        );
      }
      case 'project':
        if (state === null || projectInfo === null) return null;
        return (
          <ProjectDialog
            state={state}
            info={projectInfo}
            describe={describe}
            onClose={closeDialog}
            onSubmit={submitProject}
          />
        );
      case 'symbolEditor':
        if (state === null) return null;
        return (
          <SymbolEditorDialog
            api={api}
            state={state}
            store={catalogStore}
            language={i18n.language === 'en' ? 'en' : 'de'}
            describe={describe}
            onSave={(symbol) => execute(upsertProjectSymbol(symbol))}
            onClose={closeDialog}
          />
        );
      case 'potentialChoice':
        if (state === null) return null;
        return (
          <PotentialChoiceDialog
            state={state}
            onCancel={closeDialog}
            onChoose={(assignment) => {
              setDialog(null);
              controller?.startPotentialConnector(assignment);
            }}
          />
        );
      case 'continuation':
        return (
          <ContinuationDialog
            initial={lastContinuation}
            onCancel={closeDialog}
            onSubmit={(name) => {
              setDialog(null);
              setLastContinuation(name);
              controller?.startContinuation(name);
            }}
          />
        );
      case 'numbering':
        if (state === null) return null;
        return (
          <NumberingDialog
            state={state}
            connectivity={adapter.connectivity}
            context={{
              pageId: controller?.pageId ?? null,
              selectedWireIds: controller?.selectionInfo().wireIds ?? [],
            }}
            describe={describe}
            onCancel={closeDialog}
            onSubmit={(request) => {
              const result = adapter.execute(numberWires(request));
              if (!result.ok) return result.error;
              setDialog(null);
              setMessage({
                text:
                  result.value.changes.length === 0
                    ? t('numbering.previewNone')
                    : t('numbering.done'),
                kind: 'info',
              });
              return null;
            }}
          />
        );
      case 'potentials':
        if (state === null) return null;
        return (
          <PotentialManagerDialog
            state={state}
            language={i18n.language === 'en' ? 'en' : 'de'}
            execute={execute}
            describe={describe}
            onClose={closeDialog}
          />
        );
      case 'strips':
        if (state === null) return null;
        return (
          <TerminalStripWindow
            state={state}
            execute={execute}
            executeAll={executeAll}
            describe={describe}
            newDevice={newDevice}
            initialStripId={dialog.stripId}
            onReveal={reveal}
            onClose={closeDialog}
          />
        );
      case 'terminalTypes':
        if (state === null) return null;
        return (
          <TerminalTypesDialog
            state={state}
            language={language}
            execute={execute}
            describe={describe}
            onClose={closeDialog}
          />
        );
      case 'cableTypes':
        if (state === null) return null;
        return (
          <CableTypesDialog
            state={state}
            language={language}
            execute={execute}
            describe={describe}
            onClose={closeDialog}
          />
        );
      case 'cables':
        if (state === null) return null;
        return (
          <CableWindow
            state={state}
            language={language}
            executeResult={executeResult}
            describe={describe}
            newDevice={newDevice}
            initialCableId={dialog.cableId}
            onReveal={reveal}
            onClose={closeDialog}
          />
        );
      case 'placeTerminal':
        if (state === null) return null;
        return (
          <PlaceTerminalDialog
            state={state}
            catalog={catalogStore.catalog}
            language={language}
            newDevice={newDevice}
            onSubmit={(request) => {
              setDialog(null);
              if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
              controller?.startPlacement(request);
            }}
            onClose={closeDialog}
          />
        );
      case 'insertDevice':
        if (state === null || !('articles' in api)) return null;
        return (
          <DeviceInsertDialog
            api={api as EcadRendererApiM6}
            state={state}
            catalog={catalogStore.catalog}
            onSubmit={(choice) => {
              setDialog(null);
              if (choice.main !== null) {
                hangRequest(newDeviceRequest(flow, choice.article, choice.main, choice.count));
              } else if (projectInfo !== null) {
                setAssignTarget(null);
                setPendingDevice({ projectId: projectInfo.projectId, choice });
                showLibrary();
              }
            }}
            onClose={closeDialog}
          />
        );
      case 'cableDefinition':
        if (state === null) return null;
        return (
          <CableDefinitionDialog
            state={state}
            newDevice={newDevice}
            executeResult={executeResult}
            describe={describe}
            onSubmit={(request) => {
              setDialog(null);
              controller?.startCableDefinition(request);
            }}
            onClose={closeDialog}
          />
        );
      case 'assignCores':
        if (state === null) return null;
        return (
          <AssignCoresDialog
            state={state}
            wireIds={dialog.wireIds}
            executeAll={executeAll}
            describe={describe}
            onAssign={(cableId, strategy) => {
              const result = adapter.execute(assignCores(dialog.wireIds, cableId, strategy));
              if (!result.ok) return result.error;
              setDialog(null);
              setMessage({
                text: t('assignCores.result', {
                  assigned: assignedWireIds(result.value).length,
                  total: dialog.wireIds.length,
                }),
                kind: 'info',
              });
              return null;
            }}
            onClose={closeDialog}
          />
        );
      case 'adoptTerminals':
        if (state === null) return null;
        return (
          <AdoptTerminalsDialog
            state={state}
            objectIds={dialog.objectIds}
            newDevice={newDevice}
            runSteps={runSteps}
            describe={describe}
            onClose={closeDialog}
          />
        );
      case 'plc':
        if (state === null) return null;
        return (
          <PlcWindow
            state={state}
            connectivity={adapter.connectivity}
            newDevice={newDevice}
            initialFocus={dialog.focus}
            execute={executeResult}
            transaction={plcTransaction}
            describe={describe}
            onReveal={reveal}
            onExchange={setPlcExchange}
            onClose={closeDialog}
          />
        );
      case 'cabinet':
        if (state === null) return null;
        return (
          <CabinetWindow
            state={state}
            connectivity={adapter.connectivity}
            api={api}
            initialFocus={dialog.focus}
            execute={executeResult}
            runSteps={runSteps}
            describe={describe}
            undo={() => controller?.undo()}
            redo={() => controller?.redo()}
            onClose={closeDialog}
          />
        );
      case 'cabinetPage':
        if (state === null) return null;
        return (
          <LayoutPageDialog
            state={state}
            onClose={closeDialog}
            onCreate={(command) => {
              const result = executeResult(command);
              if (!result.ok) return describe(result.error);
              const created = result.value.changes.find((c) => c.kind === 'page' && !c.before);
              if (created !== undefined) controller?.setPage(created.id);
              return null;
            }}
          />
        );
      case 'plcPlace': {
        if (state === null) return null;
        const definition = symbolDefinitionOf(state, dialog.source);
        if (definition === undefined) return null;
        const { source, at } = dialog;
        const place = (plc?: PlcPlacement): void => {
          setDialog(null);
          const request: PlacementRequest = { source, device: 'auto', plc };
          if (at === undefined) controller?.startPlacement(request);
          else controller?.placeOnce(request, at);
        };
        return (
          <PlcSymbolDialog
            state={state}
            definition={definition}
            language={language}
            mode="place"
            note={
              projectHasOtherVersion(state, dialog.source)
                ? t('symbolLibrary.otherVersionHint')
                : undefined
            }
            initialModuleId={dialog.moduleId}
            newDevice={newDevice}
            transaction={plcTransaction}
            describe={describe}
            onConfirm={(plc) => {
              place(plc);
              return null;
            }}
            onWithout={() => {
              place();
            }}
            onClose={closeDialog}
          />
        );
      }
      case 'plcAssign': {
        const object = state?.pageObjects.get(dialog.objectId);
        if (state === null || object?.kind !== 'symbol') return null;
        const definition = state.projectSymbols.get(object.symbolId)?.definition;
        if (definition === undefined) return null;
        const current = Object.values(object.channelAssignments ?? {})[0]?.channelId ?? null;
        const moduleId =
          (object.deviceId === null
            ? undefined
            : state.getPlcModuleByDevice(object.deviceId)?.id) ?? null;
        const apply = (command: Command): EcadError | null => {
          const failure = execute(command);
          if (failure === null) setDialog(null);
          return failure;
        };
        return (
          <PlcSymbolDialog
            state={state}
            definition={definition}
            language={language}
            mode="assign"
            objectId={object.id}
            initialModuleId={moduleId}
            initialChannelId={current}
            newDevice={newDevice}
            transaction={plcTransaction}
            describe={describe}
            onConfirm={(plc) => apply(assignPlcSymbol(object.id, plc))}
            onWithout={
              moduleId === null
                ? undefined
                : () => {
                    const failure = apply(assignPlcSymbol(object.id, null));
                    if (failure !== null) showError(failure);
                  }
            }
            onClose={closeDialog}
          />
        );
      }
      case 'reportDefinitions':
        if (state === null) return null;
        return (
          <ReportDefinitionsWindow
            state={state}
            execute={execute}
            describe={describe}
            onOpenTemplates={() => {
              setDialog({ type: 'reportTemplates' });
            }}
            onClose={closeDialog}
          />
        );
      case 'reportTemplates':
        if (state === null) return null;
        return (
          <ReportTemplateEditor
            state={state}
            language={language}
            execute={execute}
            describe={describe}
            previewTable={previewTemplateTable}
            files={templateFiles}
            onError={showError}
            onClose={closeDialog}
          />
        );
      case 'createMacro':
        return state === null || projectInfo === null || !('extensions' in api) ? null : (
          <CreateMacroDialog
            state={state}
            objectIds={dialog.objectIds}
            projectInfo={projectInfo}
            language={language}
            api={(api as EcadRendererApiM11).extensions}
            describe={describe}
            onClose={closeDialog}
            onSaved={(name) => {
              setDialog(null);
              setMessage({ text: t('macros.saved', { name }), kind: 'info' });
            }}
          />
        );
      case 'macroLibrary':
        return state === null ||
          projectInfo === null ||
          currentPageId === null ||
          !('extensions' in api) ? null : (
          <MacroLibraryDialog
            state={state}
            pageId={currentPageId}
            discipline={discipline}
            projectInfo={projectInfo}
            language={language}
            api={(api as EcadRendererApiM11).extensions}
            describe={describe}
            onClose={closeDialog}
            onPlace={startMacro}
          />
        );
      case 'plugins':
        return plugins === null ? null : (
          <PluginsWindow
            api={plugins.api}
            describe={describe}
            canRun={state !== null}
            onRun={(plugin, commandId) => {
              setDialog(null);
              plugins.run({
                source: 'plugin',
                id: plugin.manifest.id,
                name: plugin.manifest.name,
                commandId,
              });
            }}
            onClose={closeDialog}
          />
        );
      case 'scripts':
        return plugins === null ? null : (
          <ScriptsWindow
            api={plugins.api}
            describe={describe}
            canRun={state !== null}
            runner={plugins.state}
            onRun={(script) => plugins.runScript(script)}
            onStop={plugins.stop}
            onClose={closeDialog}
          />
        );
      case 'templates':
        if (state === null) return null;
        return (
          <TemplatesDialog
            state={state}
            describe={describe}
            onClose={closeDialog}
            onImport={async () => {
              const imported = await api.document.importTitleBlock();
              if (!imported.ok) {
                return imported.error.code === 'CANCELLED' ? null : imported.error;
              }
              return execute(addTitleBlockTemplate(imported.value.name, imported.value.definition));
            }}
            onExport={async (id) => {
              const template = state.titleBlockTemplates.get(id);
              if (template === undefined) return null;
              const exported = await api.document.exportTitleBlock({
                file: {
                  format: TitleBlockFormat.id,
                  formatVersion: TitleBlockFormat.version,
                  name: template.name,
                  definition: template.definition,
                },
              });
              if (exported.ok) return null;
              return exported.error.code === 'CANCELLED' ? null : exported.error;
            }}
            onCopy={(id, name) => execute(copyTitleBlockTemplate(id, name))}
            onRename={(id, name) => execute(renameTitleBlockTemplate(id, name))}
            onDelete={(id) => execute(deleteTitleBlockTemplate(id))}
            onAssign={(id, asDefault) => execute(assignTitleBlockTemplate(id, { asDefault }))}
          />
        );
    }
  };

  const enabled = open && controller !== null;
  // M12: gleichbleibende Rückrufe und Elemente, damit die Listen beim Ziehen nicht neu rendern.
  const nav = useStableHandlers({
    openPage: (id: EntityId) => {
      controller?.setPage(id);
      focusCanvas();
    },
    openPageInNewTab: (id: EntityId) => {
      controller?.openPageInNewTab(id);
      focusCanvas();
    },
    newStructure: (aspect: StructureAspect, selection: NavSelection) => {
      const parentId =
        selection?.type === 'structure' && selection.aspect === aspect ? selection.id : null;
      setDialog({ type: 'structure', node: null, aspect, parentId });
    },
    newPage: onNewPage,
    edit: onEdit,
    duplicate: (id: EntityId) => {
      run(duplicatePage(id));
    },
    remove: onDelete,
    toggleReports: () => {
      setReportsExpanded((value) => !value);
    },
    openReportPage: (definitionId: EntityId, index: number) => {
      setViewer({ definitionId, index });
    },
    manageReports: () => {
      setDialog({ type: 'reportDefinitions' });
    },
    reveal: (pageId: EntityId, objectId: EntityId) => {
      controller?.revealObject(pageId, objectId);
      focusCanvas();
    },
    newDevice: onNewDevice,
    renameDevice: onRenameDevice,
    deleteDevice: onDeleteDevice,
    placeRepresentation: onPlaceRepresentation,
    openStrip: (stripId: EntityId) => {
      setDialog({ type: 'strips', stripId });
    },
    openCable: (cableId: EntityId) => {
      setDialog({ type: 'cables', cableId });
    },
    openPlc: (focus?: PlcWindowFocus) => {
      setDialog({ type: 'plc', focus });
    },
    placeRemaining: (deviceId: EntityId) => {
      if (onDevicePage()) hangRequest(remainingRequest(flow, deviceId));
    },
    placeFunction: (deviceId: EntityId, key: string) => {
      if (onDevicePage()) hangRequest(singleRequest(flow, deviceId, key));
    },
    clearAssignTarget: () => {
      setAssignTarget(null);
      setPendingDevice(null);
    },
    placeSymbol: (source: SymbolSource) => {
      if (activePending !== null) {
        const request = pendingRequest(activePending, source);
        if (request === null) return;
        focusCanvas();
        controller?.startPlacement(request);
        return;
      }
      startPlacement(
        source,
        assignTarget === null ? 'auto' : { type: 'existing', deviceId: assignTarget.deviceId },
      );
    },
    updateLayer: onUpdateLayer,
    createLayer: onCreateLayer,
    deleteLayer: (id: EntityId) => {
      run(deleteLayer(id));
    },
    selectRule: (m: RuleMessage) => {
      if (ruleSelection?.key !== m.key) setRuleSelection({ key: m.key, nextTarget: 0 });
    },
    jumpToRule: jumpToRuleMessage,
    recheck: () => {
      runRuleCheck();
    },
  });
  const reportSet = pageSnapshot.set;
  const reportTree = useMemo(
    () => (
      <ReportTree
        state={listState}
        set={reportSet}
        expanded={reportsExpanded}
        onToggle={nav.toggleReports}
        onOpenPage={nav.openReportPage}
        onManage={nav.manageReports}
      />
    ),
    [listState, reportSet, reportsExpanded, nav],
  );

  // Meldungen der Freigabesperre, die zum jetzigen Stand nicht mehr passen.
  const lock = state === null ? undefined : latestRevision(state)?.status;
  const staleLockErrors = [
    ...(lock === 'released' ? [] : [t('commandErrors.revisionReleased')]),
    ...(lock === 'checked' ? [] : [t('commandErrors.revisionChecked')]),
  ];

  return (
    <StaleErrorsContext.Provider value={staleLockErrors}>
      <div className="app">
        <Toolbar
          tool={tool}
          gridVisible={gridVisible}
          snapEnabled={snapEnabled}
          enabled={enabled}
          projectName={projectName}
          onTool={(tool) => controller?.setTool(tool)}
          onToggleGrid={() => controller?.toggleGrid()}
          onToggleSnap={() => controller?.toggleSnap()}
          onZoomFit={() => controller?.zoomToFit()}
          autoConnect={autoConnect}
          onToggleAutoConnect={() => {
            void api.settings.setAutoConnect(!autoConnect).then((result) => {
              if (result.ok) setAutoConnect(result.value.autoConnect);
              else showError(result.error);
            });
          }}
          onTemplates={() => {
            setDialog({ type: 'templates' });
          }}
          onProjectProperties={() => {
            setDialog({ type: 'project' });
          }}
          electrical={discipline === 'electrical'}
          linePresets={linePresets}
          linePreset={linePresetKey}
          onLinePreset={(key) => controller?.setLinePreset(key)}
        />
        <div className="main">
          <div className="left-column" data-area="navigator">
            <PanelTabs<LeftTab>
              testId="left-tabs"
              active={leftTab}
              onChange={setLeftTab}
              tabs={[
                { id: 'pages', label: t('leftTabs.pages') },
                { id: 'devices', label: t('leftTabs.devices') },
                { id: 'library', label: t('leftTabs.library') },
                { id: 'terminals', label: t('leftTabs.terminals') },
                { id: 'plc', label: t('leftTabs.plc') },
              ]}
              panes={{
                pages: (
                  <Navigator
                    state={listState}
                    currentPageId={currentPageId}
                    onOpenPage={nav.openPage}
                    onOpenInNewTab={nav.openPageInNewTab}
                    onNewStructure={nav.newStructure}
                    onNewPage={nav.newPage}
                    onEdit={nav.edit}
                    onDuplicate={nav.duplicate}
                    onDelete={nav.remove}
                    reports={reportTree}
                  />
                ),
                devices: (
                  <DeviceNavigator
                    state={listState}
                    language={i18n.language === 'en' ? 'en' : 'de'}
                    onReveal={nav.reveal}
                    onNewDevice={nav.newDevice}
                    onRename={nav.renameDevice}
                    onDelete={nav.deleteDevice}
                    onPlaceRepresentation={nav.placeRepresentation}
                    catalog={catalogStore.catalog}
                    onPlaceFunction={nav.placeFunction}
                    onPlaceRemaining={nav.placeRemaining}
                  />
                ),
                terminals: (
                  <TerminalCableNavigator
                    state={listState}
                    language={i18n.language === 'en' ? 'en' : 'de'}
                    onReveal={nav.reveal}
                    onOpenStrip={nav.openStrip}
                    onOpenCable={nav.openCable}
                  />
                ),
                plc: (
                  <PlcNavigator
                    state={listState}
                    visible={leftTab === 'plc'}
                    onReveal={nav.reveal}
                    onOpen={nav.openPlc}
                  />
                ),
                library: (
                  <SymbolLibraryPanel
                    store={catalogStore}
                    state={listState}
                    language={i18n.language === 'en' ? 'en' : 'de'}
                    enabled={enabled}
                    discipline={discipline}
                    pageKind={
                      currentPageId === null
                        ? null
                        : (listState?.pages.get(currentPageId)?.kind ?? null)
                    }
                    focusSignal={libraryFocus}
                    assignTarget={
                      activePending === null
                        ? assignTarget
                        : { deviceId: '', label: activePending.orderNumber }
                    }
                    onClearAssignTarget={nav.clearAssignTarget}
                    onPlace={nav.placeSymbol}
                  />
                ),
              }}
            />
          </div>
          <div className="center-column">
            <PageTabsBar api={windowApi} controller={controller} state={listState} />
            <main className="workspace" data-testid="workspace" data-rule-marker={ruleMarker ?? ''}>
              <EditorSurface
                adapter={adapter}
                getContext={getContext}
                callbacks={callbacks}
                clipboard={clipboard}
                onController={setController}
                onLog={(text, context) => {
                  api.log.write('warn', text, context);
                }}
              />
              {open ? null : <p className="empty-hint">{t('project.none')}</p>}
            </main>
            {!searchOpen || state === null ? null : (
              <SearchPanel
                state={state}
                currentPageId={currentPageId}
                focusSignal={searchFocus}
                execute={execute}
                describe={describe}
                onJump={jumpToHit}
                onClose={() => {
                  setSearchOpen(false);
                }}
              />
            )}
            {plugins?.panelOpen !== true ? null : (
              <PluginPanel
                state={plugins.state}
                onStop={plugins.stop}
                onClose={plugins.closePanel}
                onJump={plugins.jump}
                onSaveCsv={plugins.saveCsv}
              />
            )}
            {ruleCheck === null || listState === null ? null : (
              <RuleCheckArea
                api={api as EcadRendererApiM10}
                execute={execute}
                describe={describe}
                onChanged={refreshRuleCheck}
                state={listState}
                evaluation={ruleCheck.evaluation}
                stale={state !== ruleCheck.checked}
                selectedKey={ruleSelection?.key ?? null}
                codeFilter={ruleCodeFilter}
                onSelect={nav.selectRule}
                onJump={nav.jumpToRule}
                onRecheck={nav.recheck}
                onClose={closeRuleCheck}
              />
            )}
          </div>
          <div className="right-column">
            <aside
              className="properties-panel"
              data-area="properties"
              tabIndex={-1}
              aria-label={t('inspector.panelTitle')}
            >
              <header>
                <h2>{t('inspector.panelTitle')}</h2>
              </header>
              <PropertyPanel
                state={
                  // Große Auswahl: das Blatt entsteht in einer eigenen Aufgabe nach dem Loslassen.
                  propertyTarget?.type === 'objects' && propertyTarget.ids.length > LargeSelection
                    ? listState
                    : settled
                }
                target={propertyTarget}
                onEdit={applyEdit}
              />
            </aside>
            <LayerPanel
              // nicht zeitversetzt: die Häkchen sind gesteuerte Felder
              state={settled}
              onUpdate={nav.updateLayer}
              onCreate={nav.createLayer}
              onDelete={nav.deleteLayer}
            />
          </div>
        </div>
        <StatusBar
          project={project}
          controller={controller}
          revision={state === null ? null : latestRevision(state)}
          message={message}
          onOpenEnds={() => {
            runRuleCheck('wire.openEnd');
          }}
          onDismissMessage={() => {
            setMessage(null);
          }}
        />
        {renderDialog()}
        <TourHost
          api={api}
          projectOpen={open}
          tab={leftTab}
          onTab={setLeftTab}
          requested={tourRequested}
          onClosed={() => {
            setTourRequested(false);
          }}
          onError={showError}
        />
        {!shortcutsOpen ? null : (
          <ShortcutsDialog
            onClose={() => {
              setShortcutsOpen(false);
            }}
          />
        )}
        {plugins === null ? null : (
          <PluginPrompts
            prompts={plugins.state.prompts}
            onAnswer={plugins.answer}
            onStop={plugins.stop}
          />
        )}
        {/* M7: SPS-Belegung exportieren/importieren (Menü und Fenster „SPS und Bus“) */}
        {'plc' in api && settled !== null && connectivity !== null ? (
          <PlcExchangeDialog
            kind={plcExchange}
            api={api as EcadRendererApiM7}
            state={settled}
            connectivity={connectivity}
            projectName={projectName ?? ''}
            execute={execute}
            describe={describe}
            onClose={() => {
              setPlcExchange(null);
            }}
          />
        ) : null}
        {/* M6 T10: Artikelfenster (abonnieren die Artikel-Menübefehle selbst) */}
        {'articles' in api ? (
          <ArticleHost
            api={hostApi as EcadRendererApiM6}
            adapter={adapter}
            selectedOwners={() =>
              ownersFromSelection(adapter.state, controller?.getSelectionIds() ?? [])
            }
            onError={showError}
            catalog={catalogStore.catalog}
          />
        ) : null}
        {/* M9: Import und Export (abonniert die Menübefehle selbst) */}
        {'exchange' in api ? (
          <ExchangeHost
            api={hostApi as unknown as EcadRendererApiM9}
            source={adapter}
            computeReportPages={computeOutputReportPages}
            getProjectInfo={() => projectInfo}
            getCurrentPageId={() => currentPageId}
            execute={execute}
            describe={describe}
            onMessage={setMessage}
          />
        ) : null}
        {/* M5 T11: Berichtsfenster (abonniert showReports/exportReportPdf/exportReportCsv selbst) */}
        <ReportWindow
          api={hostApi}
          adapter={adapter}
          projectInfo={projectInfo}
          // Nicht nachrechnen: das hielte das Fenster beim Öffnen an; der Export tut es vorher.
          getPageOrder={() => reportPages.order}
          refreshPageOrder={async () => {
            if (!reportPages.stale) return false;
            await freshReportPages(reportPages);
            return true;
          }}
          onError={showError}
        />
        {viewer === null || settled === null ? null : (
          <ReportPageViewer
            state={settled}
            projectInfo={projectInfo}
            language={language}
            translate={(key) => i18n.t(key)}
            title={(() => {
              const definition = settled.reportDefinitions.get(viewer.definitionId);
              return definition === undefined ? '' : definitionTitle(definition, (key) => t(key));
            })()}
            definitionId={viewer.definitionId}
            pages={reportPages.pagesOf(viewer.definitionId)}
            initialIndex={viewer.index}
            onLog={(text, context) => {
              api.log.write('warn', text, context);
            }}
            onClose={() => {
              setViewer(null);
            }}
          />
        )}
        {contextMenu === null ? null : (
          <ContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            items={
              contextMenu.targets === undefined
                ? contextItems()
                : crossReferenceContextItems(contextMenu.targets)
            }
            onClose={() => {
              setContextMenu(null);
            }}
          />
        )}
        {/* M10: Übersetzungsmanager und Ansicht in Fremdsprache (abonniert den Menübefehl selbst) */}
        {'quality' in api ? (
          <TranslationsHost
            api={hostApi as EcadRendererApiM10}
            state={settled}
            projectInfo={projectInfo}
            projectName={projectName ?? ''}
            connectivity={connectivity}
            execute={execute}
            describe={describe}
            onJump={jumpToTranslation}
            onLog={(text, context) => {
              api.log.write('warn', text, context);
            }}
          />
        ) : null}
        {/* M10: Regelprüfung, Revisionen, Freigabesperre. Zuletzt, damit die Rückfrage oben liegt. */}
        {'quality' in api ? (
          <QualityHost
            api={hostApi as EcadRendererApiM10}
            source={adapter}
            projectInfo={projectInfo}
            state={settled}
            connectivity={connectivity}
            projectName={projectName ?? ''}
            execute={execute}
            describe={describe}
            onJump={(pageId, objectId) => {
              if (objectId === null) controller?.setPage(pageId);
              else controller?.revealObject(pageId, objectId);
            }}
            onUnlocked={() => {
              setMessage(null);
              // Läuft das Nachholen der Projekteigenschaften, schließt es seinen Dialog selbst.
              if (projectRetry.current) projectRetry.current = false;
              else setDialog((current) => (current?.type === 'project' ? null : current));
            }}
            onClosed={refreshRuleCheck}
          />
        ) : null}
        <TemplateEditorHost api={windowApi} controller={controller} />
        <ImageHost
          api={windowApi}
          controller={controller}
          describe={describe}
          onMessage={setMessage}
        />
        <PrintHost
          api={windowApi}
          controller={controller}
          source={adapter}
          getProjectInfo={() => projectInfo}
          computeReportPages={computeOutputReportPages}
          describe={describe}
          onMessage={setMessage}
        />
        <LibraryHost api={windowApi} controller={controller} />
        <MacroWorkshopHost api={windowApi} controller={controller} />
      </div>
    </StaleErrorsContext.Provider>
  );
}
