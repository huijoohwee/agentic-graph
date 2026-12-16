---
title: "PDF Import Launch Enhancement"
doc_type: PRD-TAD-ADR-MVP-GTM
owner: agentic-graph
status: draft
---

# PDF Import Launch Enhancement

## Goal

Enhance the existing Launch -> Toolbar -> Import -> PDF path in `agentic-graph`
so local PDF imports reuse the universal workspace import pipeline, preserve
PDF workspace metadata, and avoid any repository hardcoding of test fixture
paths.

## Scope

- `canvas/src/lib/toolbar/**`
- `canvas/src/features/markdown-workspace/workspaceImport/**`
- `canvas/src/__tests__/**`

## Validation

- Focused unit tests for the Launch/PDF import path
- Focused runtime validation for local PDF import behavior
- No repository source hardcodes
