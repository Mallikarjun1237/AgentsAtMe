import { useCallback, useEffect, useRef, useState } from "react";
import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  Position,
  ReactFlow,
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  getBezierPath,
  type Connection,
  type Edge,
  type EdgeChange,
  type EdgeProps,
  type Node,
  type NodeChange,
  type NodeProps,
} from "@xyflow/react";
import { Plus, Trash2, X } from "lucide-react";
import type { AgentDSLSpec, DSLEdge, DSLNode } from "../types";

const NODE_PALETTE: Array<{
  type: DSLNode["node_type"];
  label: string;
  group: "trigger" | "data" | "ai";
}> = [
  { type: "trigger_manual", label: "Ask Question (Trigger)", group: "trigger" },
  { type: "trigger_folder_watch", label: "Watch Office Folder", group: "trigger" },
  { type: "rag_retriever", label: "Read Private Docs", group: "ai" },
  { type: "duckdb_analyst", label: "Check Private Spreadsheets", group: "data" },
  { type: "ml_anomaly_predictor", label: "Spot Unusual Numbers", group: "data" },
  { type: "llm_reasoner", label: "Local AI Summary", group: "ai" },
  { type: "policy_guardrail", label: "Privacy & Safety Check", group: "ai" },
  { type: "approval_gate", label: "Human Sign-Off Gate", group: "trigger" },
  { type: "report_output", label: "Cited Final Report", group: "data" },
];

function nodeThemeClass(nodeType: DSLNode["node_type"]): string {
  if (nodeType.startsWith("trigger_") || nodeType === "approval_gate") {
    return "af-node-trigger";
  }
  if (
    nodeType === "duckdb_analyst" ||
    nodeType === "ml_anomaly_predictor" ||
    nodeType === "report_output"
  ) {
    return "af-node-data";
  }
  return "af-node-ai";
}

function StepNode({ id, data, selected }: NodeProps) {
  const nodeType = (data?.nodeType as DSLNode["node_type"]) || "llm_reasoner";
  const label = String(data?.rawLabel || data?.label || id);
  const onDelete = data?.onDelete as ((nodeId: string) => void) | undefined;

  return (
    <div
      className={`relative min-w-[180px] max-w-[220px] rounded-2xl px-3.5 py-2.5 shadow-sm transition ${nodeThemeClass(
        nodeType
      )} ${selected ? "ring-2 ring-[#FF6B3D] ring-offset-1" : ""}`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!w-2.5 !h-2.5 !bg-[#5B3FD9] !border-white"
      />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-wider opacity-70">
            {nodeType.replace(/_/g, " ")}
          </div>
          <div className="text-xs font-bold leading-snug mt-0.5 break-words">{label}</div>
        </div>
        {onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(id);
            }}
            aria-label={`Delete step ${label}`}
            title="Delete this block"
            className="nodrag nopan w-5 h-5 rounded-lg bg-red-600/90 hover:bg-red-600 text-white flex items-center justify-center shrink-0 cursor-pointer shadow-xs transition"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!w-2.5 !h-2.5 !bg-[#FF6B3D] !border-white"
      />
    </div>
  );
}

function DeletableEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  data,
  selected,
}: EdgeProps) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });
  const onDeleteEdge = data?.onDelete as ((edgeId: string) => void) | undefined;

  return (
    <>
      <BaseEdge
        path={edgePath}
        style={{
          ...style,
          stroke: selected ? "#FF6B4A" : "#7C3AED",
          strokeWidth: selected ? 3 : 2,
        }}
      />
      <EdgeLabelRenderer>
        <div
          style={{
            position: "absolute",
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            pointerEvents: "all",
          }}
          className="nodrag nopan"
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDeleteEdge?.(id);
            }}
            aria-label="Delete connection"
            title="Delete connection"
            className="w-5 h-5 rounded-full bg-white hover:bg-red-600 border border-[#DDD3FF] hover:border-red-600 text-[#C8461E] hover:text-white flex items-center justify-center shadow-sm cursor-pointer transition"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

const NODE_TYPES = { customStep: StepNode };
const EDGE_TYPES = { deletable: DeletableEdge };

interface Props {
  spec: AgentDSLSpec;
  onChange: (nodes: DSLNode[], edges: DSLEdge[]) => void;
  heightClass?: string;
}

export function AgentFlowCanvas({ spec, onChange, heightClass = "h-[480px]" }: Props) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const nodesRef = useRef<Node[]>([]);
  const edgesRef = useRef<Edge[]>([]);

  function emitSynced(nextNodes: Node[], nextEdges: Edge[]) {
    const syncedNodes: DSLNode[] = nextNodes.map((n) => ({
      id: n.id,
      node_type: (n.data?.nodeType as DSLNode["node_type"]) || "llm_reasoner",
      label: String(n.data?.rawLabel || n.data?.label || n.id),
      config: (n.data?.config as Record<string, unknown>) || {},
      position: n.position,
    }));
    const syncedEdges: DSLEdge[] = nextEdges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      condition: null,
    }));
    onChangeRef.current(syncedNodes, syncedEdges);
  }

  const handleDeleteNode = useCallback((nodeId: string) => {
    const nextNodes = nodesRef.current.filter((n) => n.id !== nodeId);
    const nextEdges = edgesRef.current.filter((e) => e.source !== nodeId && e.target !== nodeId);
    nodesRef.current = nextNodes;
    edgesRef.current = nextEdges;
    setNodes(nextNodes);
    setEdges(nextEdges);
    setSelectedNodeId((prev) => (prev === nodeId ? null : prev));
    emitSynced(nextNodes, nextEdges);
  }, []);

  const handleDeleteEdge = useCallback((edgeId: string) => {
    const nextEdges = edgesRef.current.filter((e) => e.id !== edgeId);
    edgesRef.current = nextEdges;
    setEdges(nextEdges);
    emitSynced(nodesRef.current, nextEdges);
  }, []);

  const buildFlowNodes = useCallback(
    (dslNodes: DSLNode[]): Node[] =>
      dslNodes.map((n) => ({
        id: n.id,
        type: "customStep",
        position: n.position || { x: 100, y: 100 },
        data: {
          label: n.label,
          nodeType: n.node_type,
          rawLabel: n.label,
          config: n.config || {},
          onDelete: handleDeleteNode,
        },
      })),
    [handleDeleteNode]
  );

  const buildFlowEdges = useCallback(
    (dslEdges: DSLEdge[]): Edge[] =>
      dslEdges.map((e) => ({
        id: e.id,
        type: "deletable",
        source: e.source,
        target: e.target,
        animated: true,
        data: { onDelete: handleDeleteEdge },
      })),
    [handleDeleteEdge]
  );

  const [nodes, setNodes] = useState<Node[]>(() => buildFlowNodes(spec.nodes));
  const [edges, setEdges] = useState<Edge[]>(() => buildFlowEdges(spec.edges));
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  nodesRef.current = nodes;
  edgesRef.current = edges;

  useEffect(() => {
    const nextNodes = buildFlowNodes(spec.nodes);
    const nextEdges = buildFlowEdges(spec.edges);
    nodesRef.current = nextNodes;
    edgesRef.current = nextEdges;
    setNodes(nextNodes);
    setEdges(nextEdges);
  }, [spec.nodes, spec.edges, buildFlowNodes, buildFlowEdges]);

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    const updated = applyNodeChanges(changes, nodesRef.current);
    const removedIds = new Set(changes.filter((c) => c.type === "remove").map((c) => c.id));
    const updatedEdges = removedIds.size
      ? edgesRef.current.filter((e) => !removedIds.has(e.source) && !removedIds.has(e.target))
      : edgesRef.current;
    nodesRef.current = updated;
    edgesRef.current = updatedEdges;
    setNodes(updated);
    if (removedIds.size) setEdges(updatedEdges);
    if (changes.some((c) => c.type !== "select" && c.type !== "dimensions")) {
      emitSynced(updated, updatedEdges);
    }
  }, []);

  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    const updated = applyEdgeChanges(changes, edgesRef.current);
    edgesRef.current = updated;
    setEdges(updated);
    if (changes.some((c) => c.type !== "select")) {
      emitSynced(nodesRef.current, updated);
    }
  }, []);

  const onConnect = useCallback(
    (connection: Connection) => {
      const updated = addEdge(
        {
          ...connection,
          id: `e_${Date.now().toString().slice(-5)}`,
          type: "deletable",
          animated: true,
          data: { onDelete: handleDeleteEdge },
        },
        edgesRef.current
      );
      edgesRef.current = updated;
      setEdges(updated);
      emitSynced(nodesRef.current, updated);
    },
    [handleDeleteEdge]
  );

  function addNode(nodeType: DSLNode["node_type"], label: string) {
    const id = `n_${Date.now().toString().slice(-5)}`;
    const newNode: Node = {
      id,
      type: "customStep",
      position: {
        x: 90 + (nodesRef.current.length % 4) * 210,
        y: 80 + Math.floor(nodesRef.current.length / 4) * 120,
      },
      data: {
        label,
        nodeType,
        rawLabel: label,
        config: {},
        onDelete: handleDeleteNode,
      },
    };
    const nextNodes = [...nodesRef.current, newNode];
    nodesRef.current = nextNodes;
    setNodes(nextNodes);
    setSelectedNodeId(id);
    emitSynced(nextNodes, edgesRef.current);
  }

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) || null;

  return (
    <div className="space-y-3">
      <div className="bg-white border border-[#E5E0EE] rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs shadow-sm">
        <span className="text-[#5F5A75]">
          Drag between handles to connect steps. Click <strong className="text-[#C8461E]">×</strong> on any block or connecting line to delete it.
        </span>
        {selectedNode && (
          <button
            type="button"
            onClick={() => handleDeleteNode(selectedNode.id)}
            className="px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete Selected: {String(selectedNode.data?.rawLabel || selectedNode.id)}
          </button>
        )}
      </div>

      <div className="grid lg:grid-cols-12 gap-4">
        <div className="lg:col-span-3 bg-white border border-[#E5E0EE] rounded-2xl p-4 space-y-2 shadow-sm">
          <div className="text-xs font-bold uppercase tracking-wider text-[#5F5A75] mb-2">
            Add Step to Flow
          </div>
          {NODE_PALETTE.map((item) => (
            <button
              key={item.type}
              type="button"
              onClick={() => addNode(item.type, item.label)}
              className="w-full text-left px-3 py-2 rounded-xl bg-[#FAF8F5] hover:bg-[#EFEAFF] border border-[#E5E0EE] hover:border-[#5B3FD9] text-xs font-semibold text-[#1C1635] flex items-center justify-between transition cursor-pointer"
            >
              {item.label}
              <Plus className="w-3.5 h-3.5 text-[#FF6B3D]" />
            </button>
          ))}
        </div>

        <div
          className={`lg:col-span-9 ${heightClass} bg-[#FAF8F5] border border-[#DDD3FF] rounded-2xl overflow-hidden shadow-sm`}
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_e, node) => setSelectedNodeId(node.id)}
            onPaneClick={() => setSelectedNodeId(null)}
            deleteKeyCode={["Backspace", "Delete"]}
            fitView
          >
            <Background color="#6B657B" gap={18} />
            <Controls />
          </ReactFlow>
        </div>
      </div>
    </div>
  );
}
