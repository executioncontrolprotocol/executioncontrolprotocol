/**
 * Execution graph encoder: manifest to React Flow nodes and edges, layout and run status.
 * @category App
 */
export { executionToReactFlow } from "./execution-to-reactflow.js"
export { loopThenDetourPath } from "./flow-edge-path.js"
export { flowEdges, flowEdgeId, joinTargetIds, type ReactFlowFlowEdge } from "./flow-edges.js"
export {
  LOOP_THEN_DETOUR_GAP,
  annotateLoopThenDetours,
  loopBodyBottomY,
  loopThenDetourY,
  loopsInManifest,
  manifestNodeIdsInList,
} from "./loop-then-detour.js"
export {
  ifSidesByNodeId,
  isFlowEdgeUntaken,
  isUntakenSide,
  type IfChoices,
  type IfSideRef,
} from "./if-sides.js"
export {
  autoFlowParamsForAttach,
  connectFlow,
  connectFlowTarget,
  deleteFlow,
  FLOW_EDIT_CYCLE,
  FLOW_EDIT_DETACHED,
  FLOW_EDIT_HANDLE,
  FLOW_EDIT_IO,
  FLOW_EDIT_JOIN,
  FLOW_EDIT_LAST_STEP,
  FLOW_EDIT_SELF,
  flowConnectionRefusal,
  flowDeletePreview,
  hasIncomingFlow,
  isValidFlowConnection,
  placementForFlowEdge,
  type ConnectFlowParams,
} from "./flow-edit.js"
export { flowEdgeAtPoint, flowEdgeAtPointInDocument } from "./flow-edge-hit.js"
export {
  CONNECTION_LINE_DATA_STROKE,
  CONNECTION_LINE_DATA_WIDTH,
  CONNECTION_LINE_FLOW_STROKE,
  CONNECTION_LINE_FLOW_WIDTH,
  CONNECTION_LINE_INVALID_STROKE,
  CONNECTION_LINE_INVALID_WIDTH,
  connectionLineStroke,
  type ConnectionLineStrokeInput,
} from "./connection-line-style.js"
export {
  FLOW_DO_HANDLE,
  FLOW_EACH_HANDLE,
  FLOW_ELSE_HANDLE,
  FLOW_HANDLE_PREFIX,
  FLOW_IF_THEN_HANDLE,
  FLOW_PATH_HANDLE_PREFIX,
  FLOW_THEN_HANDLE,
  flowPathHandle,
  flowPortsForNode,
  isFlowHandle,
  type FlowPortLayout,
  type FlowPortSpec,
  type FlowPortTone,
} from "./flow-handles.js"
export {
  NODE_CARD_WIDTH,
  NODE_DATA_PAD_TOP,
  NODE_FLOW_PAD_TOP,
  NODE_HANDLE_SIZE,
  NODE_HEADER_CHIP_ROW_HEIGHT,
  NODE_HEADER_HEIGHT,
  NODE_IO_WIDTH,
  nodeHeaderHasChipRow,
  nodeHeaderHeight,
  NODE_PORT_ROW_HEIGHT,
  NODE_SECTION_PAD_BOTTOM,
  dataRowCenterY,
  dataSectionHeight,
  flowRowCenterY,
  flowSectionHeight,
  nodeBodyHeight,
  nodeBodyMetrics,
  type NodeBodyMetrics,
} from "./node-body-metrics.js"
export { readerScope } from "./read-order.js"
export { analyseMergePort, type MergePortAnalysis, type ScopeSegment as MergeScopeSegment } from "./merge-port-scope.js"
export {
  kindSwitchAvailability,
  switchControlKind,
  KIND_SWITCH_TOO_MANY_PATHS,
  type ControlPanelKind,
  type KindSwitchOption,
} from "./kind-switch.js"
export {
  addInputPort,
  renameInputPort,
  removeInputPort,
  uniquePortIdFromSource,
  PORT_EDIT_DUPLICATE,
  PORT_EDIT_NOT_MULTI,
} from "./port-edit.js"
export {
  attachAfter,
  CONNECTION_EDIT_HANDLE,
  CONNECTION_EDIT_INCOMPATIBLE,
  CONNECTION_EDIT_REF_AMBIGUOUS,
  CONNECTION_EDIT_INSIDE,
  CONNECTION_EDIT_NOT_BINDING,
  CONNECTION_EDIT_ORDER,
  CONNECTION_EDIT_SELF,
  connectInput,
  connectInputAndAttach,
  CONNECTION_EDIT_NOT_STEP,
  CONNECTION_EDIT_SOURCE_DETACHED,
  CONNECTION_EDIT_INPUT_ORIGIN,
  placementManifestForDetachedConnect,
  insertConnectedStep,
  insertConnectedControlNode,
  type ConnectInputTarget,
  deleteParallelLine,
  deleteConnector,
  deleteSequenceLink,
  connectorDeletePreview,
  detachedNodeIds,
  disconnectInput,
} from "./connection-edit.js"
export {
  deleteSelection,
  isStructureHeaderSelection,
  type DeleteSelection,
} from "./delete-selection.js"
export {
  addParallelPath,
  appendEmptyParallelPath,
  conditionForm,
  IF_DEFAULT_EXPRESSION,
  normalizeRefPath,
  PANEL_EDIT_CONDITION_FORM,
  PANEL_EDIT_INPUT_KEY,
  PANEL_EDIT_PATH_EMPTY,
  PANEL_EDIT_REF_PATH,
  PANEL_EDIT_SCHEMA_OBJECT,
  PANEL_EDIT_SCRIPT_FILE,
  PANEL_EDIT_STATE_KEY,
  parseLiteralInput,
  parseSchemaText,
  setIfAccepts,
  setIfConditionForm,
  setIfConditionText,
  setIfInputBinding,
  setIfLabel,
  setLoopDriver,
  setLoopLabel,
  setParallelLabel,
  setParallelMaxConcurrency,
  setStructureLabel,
  type ConditionForm,
  type ConditionHolder,
  type InputBindingEdit,
  type SchemaTextResult,
} from "./panel-edit.js"
export {
  isScriptStepCapability,
  type AddStepCapability,
  addCapabilityStep,
  allocateAsName,
  findStructure,
  placementForConnectionOrigin,
  type AddStepPlacement,
  type AddStepResult,
} from "./add-step.js"
export { firstMatchingPort, portTypeKind, portsAreCompatible, type PortTypeKind } from "./port-compat.js"
export { schemaFromReactFlowPort, sourcePortPropertySchema } from "./source-port-schema.js"
export { scopeForStateRef, sourceScope, sourceVisibleTo, type ScopeSegment } from "./read-order.js"
export {
  connectInputTarget,
  dataConnectionRefusal,
  isDataHandle,
  isValidDataConnection,
  portOnDocument,
} from "./data-connect.js"
export {
  STRUCTURE_EDIT_CONTIGUOUS,
  STRUCTURE_EDIT_EMPTY_STEPS,
  STRUCTURE_EDIT_PARALLEL_MIN,
  STRUCTURE_EDIT_STEP_NOT_FOUND,
  STRUCTURE_EDIT_STRUCTURE_NOT_FOUND,
  deleteStep,
  removeStructure,
  unwrapStructure,
  addControlNode,
  CONTROL_NODE_ENTRY_ID,
  type AddControlNodeResult,
  wrapSelectionIds,
  wrapSteps,
  setLoopField,
  setLoopMode,
  type LoopMode,
  type StructureEditResult,
} from "./structure-edit.js"
export {
  collectSteps,
  EXPR_HANDLE_ID,
  extractDataEdges,
  formatExprBadge,
  longestMatchingPortId,
  OUTPUT_HANDLE_ID,
  parseStateRef,
  resolveInputHandle,
  stateKeyFromExpr,
  stateReadsFromExpr,
  walkInputExprs,
  walkInputRefs,
  walkManifestPlacements,
} from "./extract-data-edges.js"
export {
  acceptsPropertyKeys,
  acceptsReactFlowNode,
  EXECUTION_ACCEPTS_NODE_ID,
  EXECUTION_RETURNS_NODE_ID,
  isStepNode,
  portsFromJsonSchemaObject,
  returnsReactFlowNode,
  returnsSourceKeys,
} from "./io-from-schema.js"
export {
  flattenJsonSchemaProperties,
  isJsonObject,
  jsonSchemaObjectProperties,
  type JsonSchemaProperty,
} from "./json-schema.js"
export {
  isExprMarker,
  isRefMarker,
  isScriptMarker,
  isStateMarker,
  refPathFromValue,
  refPathsFromValue,
} from "./markers.js"
export {
  ensureInputPort,
  ensureOutputPort,
  formatLiteralValue,
  portsForStep,
  truncateLiteralPreview,
} from "./ports-from-schema.js"
export {
  fileRefValueSchemaHint,
  isFileValueSchemaHint,
  typeLabelFromSchema,
  valueSchemaFromEqlLabel,
  valueSchemaFromJsonSchemaProp,
  valueSchemasFromCapabilitySchema,
  type ValueSchemaHint,
} from "./value-schema-hint.js"
export {
  loopsCrossedBetween,
  loopDepthForStep,
  typeLabelCrossingLoops,
} from "./loop-export-type.js"
export {
  boundsAroundNodeIds,
  DEFAULT_NODE_WIDTH,
  frameBounds,
  FRAME_PADDING,
  unionRect,
  type BoundsNode,
  type FrameMembership,
  type FrameRect,
} from "./layout.js"
export {
  layoutManifestTree,
  sideStackGap,
  treeLayoutReactFlowDocument,
  translateDocumentNodes,
  documentMaxY,
  TREE_FORK_GAP,
  TREE_GAP_X,
  TREE_GAP_Y,
  TREE_NEST_GAP,
  TREE_NODE_WIDTH,
  documentBounds,
} from "./tree-layout.js"
export {
  POSITION_STORAGE_PREFIX,
  parsePositionOverrides,
  placeWithOverrides,
  positionStorageKey,
  prunePositionOverrides,
  reactFlowLayoutFitKey,
  type NodePosition,
  type PositionOverrides,
} from "./positions.js"
export {
  ReactFlowRunProgress,
  reactFlowRunProgress,
  type ReactFlowProgressEventName,
} from "./progress.js"
export {
  applyRunEvent,
  createRunGraphState,
  ifSideRunState,
  reduceRunEvent,
  replayRunEvents,
  type RunGraphLoopItems,
  type RunGraphLoop,
  type RunGraphState,
  type RunGraphStep,
} from "./map-run-events.js"
export {
  EMPTY_INPUT_PORT_ID,
  LOOP_COUNT_HANDLE,
  LOOP_INDEX_HANDLE,
  LOOP_ITEM_HANDLE,
  LOOP_ITEMS_HANDLE,
} from "./types.js"
export type {
  CapabilityIoSchemas,
  CapabilitySchemaIndex,
  ReactFlowControlData,
  ReactFlowControlKind,
  ReactFlowDocument,
  ReactFlowEdge,
  ReactFlowEdgeKind,
  ReactFlowEncodeOptions,
  ReactFlowIfData,
  ReactFlowIfChoiceDetail,
  ReactFlowLoopItemsData,
  ReactFlowLoopProgressDetail,
  ReactFlowIoData,
  ReactFlowIoKind,
  ReactFlowLoopRoundDetail,
  ReactFlowNode,
  FlowEdgeTint,
  ReactFlowFlowEdgeData,
  ReactFlowDataEdgeData,
  ReactFlowPlainEdgeData,
  ReactFlowParallelData,
  ReactFlowPort,
  ReactFlowPortBinding,
  ReactFlowRunLifecycleDetail,
  ReactFlowRunOutcome,
  ReactFlowStepData,
  ReactFlowStepStatus,
  ReactFlowStepStatusDetail,
} from "./types.js"