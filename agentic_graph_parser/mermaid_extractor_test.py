import unittest

from .graph_builder import parse_markdown_text_to_graph_jsonld


class MermaidExtractorTest(unittest.TestCase):
    def test_extracts_flowchart_sequence_and_er_diagrams_into_jsonld_graph(self) -> None:
        md = "\n".join([
            "# System Overview",
            "",
            "```mermaid",
            "flowchart LR",
            "  direction LR",
            "  A[Client] & B[Worker] --> C{Gateway}; C -->|ok| D((Store))",
            "```",
            "",
            "```mermaid",
            "sequenceDiagram",
            "  participant API as Public API",
            "  participant DB",
            "  loop Retry",
            "    API->>+DB: Query",
            "    DB-->>-API: Rows",
            "  end",
            "```",
            "",
            "```mermaid",
            "erDiagram",
            "  ACCOUNT ||--o{ INVOICE : owns",
            "```",
        ])
        doc = parse_markdown_text_to_graph_jsonld(md, graph_id="md:test")
        graph = doc["@graph"]
        diagrams = [item for item in graph if item.get("@type") == "MermaidDiagram"]
        m_nodes = [item for item in graph if item.get("@type") == "MermaidNode"]
        points_to = [
            item for item in graph
            if item.get("@type") == "Edge" and item.get("relation") == "pointsTo"
        ]

        self.assertEqual([d["properties"]["diagramKind"] for d in diagrams], ["flowchart", "sequence", "er"])
        node_names = {n["properties"]["nodeName"] for n in m_nodes}
        self.assertTrue({"A", "B", "C", "D", "API", "DB", "ACCOUNT", "INVOICE"}.issubset(node_names))
        self.assertGreaterEqual(len(points_to), 6)


if __name__ == "__main__":
    unittest.main()
