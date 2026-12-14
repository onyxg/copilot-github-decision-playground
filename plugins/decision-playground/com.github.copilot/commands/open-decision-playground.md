---
description: Open the Decision Models Playground canvas.
---

# Open Decision Playground

Call `open_canvas` once with:

```json
{
  "canvasId": "decision-playground",
  "instanceId": "decision-playground",
  "input": {}
}
```

If the user named a sample scenario or a model, pass it as `input.sample` (a sample id from the canvas's `list_samples` action) or `input.model`.

After success, reply "Decision playground is open" in the user's language. If opening fails, say so briefly without retrying.
