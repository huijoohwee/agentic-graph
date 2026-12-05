import re
from typing import Any, Callable, Dict, List, Optional, Set

from .common import slugify

MERMAID_HEADER_RE = re.compile(
    r"^\s*(graph|flowchart|sequenceDiagram|erDiagram|classDiagram(?:-v2)?|stateDiagram(?:-v2)?|mindmap|gitGraph|gitgraph|gantt|timeline|architecture(?:-beta)?|eventmodeling)\b",
    re.IGNORECASE,
)

FLOW_ARROW_RE = re.compile(r"\s*(?:-->|-\.->|==>|---)(?:\s*\|([^|]+)\|)?\s*")
SEQ_ARROW_RE = re.compile(
    r'^([A-Za-z_][\w.-]*|"[^"]+")\s*(?:<<-->>|<<->>|-->>|->>|--\)|-\)|--x|-x|-->|->)[+-]?\s*([A-Za-z_][\w.-]*|"[^"]+")\s*:\s*(.*)$'
)
ER_REL_RE = re.compile(r'^("[^"]+"|[A-Za-z0-9_.-]+)\s+[|o}{]+(?:--|\.\.)[|o}{]+\s+("[^"]+"|[A-Za-z0-9_.-]+)(?:\s*:\s*(.*))?$')
NODE_SHAPE_RE = re.compile(r'^([A-Za-z0-9_.-]+)\s*(?:\[\[([^\]]+)\]\]|\(\(([^)]+)\)\)|\{\{([^}]+)\}\}|\["([^"]+)"\]|\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})?$')


def detect_mermaid_diagram_kind(code: str) -> Optional[str]:
    lines = str(code or "").splitlines()
    idx = 0
    while idx < len(lines):
        t = lines[idx].strip()
        if not t or t.startswith("%%"):
            idx += 1
            continue
        if t == "---":
            close = next((j for j in range(idx + 1, len(lines)) if lines[j].strip() == "---"), -1)
            if close >= 0:
                idx = close + 1
                continue
        m = MERMAID_HEADER_RE.match(t)
        if not m:
            return None
        tok = m.group(1).lower()
        if tok in ("graph", "flowchart"):
            return "flowchart"
        if tok == "sequencediagram":
            return "sequence"
        if tok == "erdiagram":
            return "er"
        if tok.startswith("classdiagram"):
            return "class"
        if tok.startswith("statediagram"):
            return "state"
        if tok.startswith("architecture"):
            return "architecture"
        return tok
    return None


def _parse_flow_token(token: str) -> Optional[tuple[str, str]]:
    clean = re.sub(r":::[A-Za-z0-9_-]+$", "", token.strip()).strip()
    if not clean or clean.lower() in ("end", "subgraph") or re.match(r"^(?:direction|style|classDef|class|linkStyle|click)\b", clean, re.I):
        return None
    m = NODE_SHAPE_RE.match(clean)
    if not m:
        return None
    name = m.group(1)
    label = next((g for g in m.groups()[1:] if g), name)
    return name, label.strip()


def extract_mermaid_elements(
    *,
    code: str,
    gid: str,
    owner_id: str,
    diagram_key: str,
    nodes: List[Dict[str, Any]],
    edges: List[Dict[str, Any]],
    node_id_set: Set[str],
    meta_block: Dict[str, Any],
    add_edge: Callable[..., None],
) -> Optional[str]:
    kind = detect_mermaid_diagram_kind(code)
    if not kind:
        return None

    diag_id = f"mermaid:{gid}:{diagram_key}"
    if diag_id not in node_id_set:
        nodes.append({
            "@id": diag_id,
            "@type": "MermaidDiagram",
            "labels": ["MermaidDiagram"],
            "name": f"Mermaid ({kind})",
            "chunk_text": code[:800],
            "properties": {"diagramKind": kind, "code": code},
            "metadata": meta_block,
        })
        node_id_set.add(diag_id)
        add_edge(edges, owner_id, "hasMermaidDiagram", diag_id, meta=meta_block)

    def ensure_mnode(raw_name: str, label: str) -> str:
        safe = raw_name.strip().strip('"')
        nid = f"mermaid:{gid}:{diagram_key}:node:{slugify(safe)}"
        if nid not in node_id_set:
            nodes.append({
                "@id": nid,
                "@type": "MermaidNode",
                "labels": ["MermaidNode"],
                "name": label or safe,
                "chunk_text": (label or safe)[:800],
                "properties": {"nodeName": safe, "label": label or safe, "diagramKind": kind},
                "metadata": meta_block,
            })
            node_id_set.add(nid)
            add_edge(edges, diag_id, "hasMermaidNode", nid, meta=meta_block)
        return nid

    for raw_line in str(code or "").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("%%") or MERMAID_HEADER_RE.match(line):
            continue
        if kind == "flowchart":
            for stmt in [s.strip() for s in line.split(";") if s.strip()]:
                if re.match(r"^(?:subgraph|end|direction|classDef|class|style|linkStyle|click)\b", stmt, re.I):
                    continue
                parts = FLOW_ARROW_RE.split(stmt)
                if len(parts) == 1:
                    for tok in stmt.split("&"):
                        parsed = _parse_flow_token(tok)
                        if parsed:
                            ensure_mnode(parsed[0], parsed[1])
                else:
                    srcs = [p for p in (_parse_flow_token(t) for t in parts[0].split("&")) if p]
                    for k in range(1, len(parts), 2):
                        edge_lbl = (parts[k] or "").strip()
                        tgts = [p for p in (_parse_flow_token(t) for t in parts[k + 1].split("&")) if p] if k + 1 < len(parts) else []
                        for s_name, s_lbl in srcs:
                            sid = ensure_mnode(s_name, s_lbl)
                            for t_name, t_lbl in tgts:
                                tid = ensure_mnode(t_name, t_lbl)
                                add_edge(edges, sid, "pointsTo", tid, props={"label": edge_lbl} if edge_lbl else None, meta=meta_block)
                        if tgts:
                            srcs = tgts
        elif kind == "sequence":
            pm = re.match(r"^(?:participant|actor)\s+([A-Za-z_][\w.-]*)(?:\s+as\s+(.+))?$", line, re.I)
            if pm:
                ensure_mnode(pm.group(1), (pm.group(2) or pm.group(1)).strip())
                continue
            sm = SEQ_ARROW_RE.match(line)
            if sm:
                sid = ensure_mnode(sm.group(1), sm.group(1).strip('"'))
                tid = ensure_mnode(sm.group(2), sm.group(2).strip('"'))
                add_edge(edges, sid, "pointsTo", tid, props={"label": sm.group(3).strip()}, meta=meta_block)
        elif kind == "er":
            em = ER_REL_RE.match(line)
            if em:
                sid = ensure_mnode(em.group(1), em.group(1).strip('"'))
                tid = ensure_mnode(em.group(2), em.group(2).strip('"'))
                add_edge(edges, sid, "pointsTo", tid, props={"label": (em.group(3) or "").strip()}, meta=meta_block)
        elif kind == "state":
            stm = re.match(r"^(\[\*\]|[A-Za-z0-9_.-]+)\s*-->\s*(\[\*\]|[A-Za-z0-9_.-]+)(?:\s*:\s*(.*))?$", line)
            if stm:
                sid = ensure_mnode("start" if stm.group(1) == "[*]" else stm.group(1), stm.group(1))
                tid = ensure_mnode("end" if stm.group(2) == "[*]" else stm.group(2), stm.group(2))
                add_edge(edges, sid, "pointsTo", tid, props={"label": (stm.group(3) or "").strip()}, meta=meta_block)
    return kind
