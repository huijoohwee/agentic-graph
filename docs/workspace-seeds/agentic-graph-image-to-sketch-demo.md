---
title: "Image to Sketch"
doc_type: "Workspace Demo"
status: "local-editable-example"
publish_scope: "local-only"
kgCanvasSurfaceMode: "2d"
kgCanvasRenderMode: "2d"
kgCanvas2dRenderer: "d3"
kgDocumentSemanticMode: "document"
kgFrontmatterModeEnabled: true
kgDocumentStructureBaselineLock: false
flow:
  direction: LR
  nodes:
    - id: image-sketch-landscape
      label: "Editable landscape"
      type: Sketch
      position: {x: 0, y: 0}
      properties:
        "visual:shape": rect
        "visual:width": 240
        "visual:height": 160
        "visual:hideLabel": true
        "visual:fill": transparent
        "visual:stroke": transparent
        "visual:sketch":
          caption: false
          marks:
            - {d: "M4 4 L116 4 L116 96 L4 96 Z", fill: "none", stroke: "#64748b", width: 2}
            - {d: "M91 19 A 8 8 0 1 0 92 35 A 8 8 0 1 0 91 19 Z", fill: "#fbbf24", stroke: "#92400e", width: 2}
            - {d: "M5 77 L32 39 L60 72 L79 50 L115 81 L115 95 L5 95 Z", fill: "#86b99a", stroke: "#32644a", width: 2}
  edges: []
---

# Image to Sketch

Turn a raster diagram into editable Canvas figures on this device. This source
contains a small authored vector example so the Canvas can be inspected without
an image or a service. Select its landscape figure to inspect the stored marks.

## Try your own image

1. Open the launch menu and choose **Import Image → Image to Sketch** to choose
   a raster file. You can also use **Import URL → Image to Sketch · Image URL**
   for an accessible image URL.
2. Review the traced regions. Select a region to rename or exclude it. Review
   suggested connectors and choose whether to keep their ink, link regions, or
   use a live connector.
3. Choose **Apply to Canvas** to add the reviewed figures to the active document,
   or **Create sketch** to open a new local sketch document.
4. Inspect the resulting figures on Canvas. Use Undo to reverse the Canvas edit
   and Save when you want to retain the document.

The original image stays unchanged. Tracing runs locally. Optional OCR can
suggest labels and may need to download its engine and language files. Review
suggestions before applying them. Complex images may need cropping or manual
correction.

## Related entry points

- **Sketch on Canvas** also accepts the local Chat command
  `/canvas.project @image @canvas #canvas #sketch`.
- The Media image preview offers **Image to Sketch** for the displayed image.
- The example above is authored vector data, and does not claim to be a trace
  of any particular image.
