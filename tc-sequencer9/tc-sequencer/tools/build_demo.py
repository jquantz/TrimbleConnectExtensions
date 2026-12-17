"""Bundle the extension + mock viewer into one self-contained demo page (dist/demo.html)
for publishing as a hosted page. Usage: python tools/build_demo.py  (needs npx esbuild)"""
import subprocess, re, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
js = subprocess.run(["npx", "esbuild", "js/app.js", "--bundle", "--format=iife", "--target=es2020", "--minify"],
                    cwd=root, capture_output=True, text=True, check=True).stdout
css = (root / "css/app.css").read_text()
html = (root / "index.html").read_text()
body = html[html.index("<body>") + 6: html.index("</body>")]
body = re.sub(r'<script type="module" src="js/app.js"></script>', "", body)
page = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>MT_Sequencer</title>
<meta name="claude:search" content="Interactive demo of MT_Sequencer, a Trimble Connect 3D Viewer extension for construction sequencing. Click objects in a mock two-storey glulam and CLT timber frame to record an erection order, re-order steps by dragging, load a CSV schedule, play the build-up animation and export it as an MP4 video. A white side panel with blue controls sits beside an isometric model view.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;600;700&display=swap">
<style>
{css}
</style>
</head>
<body>
{body}
<script>window.TC_SEQ_DEMO = true;</script>
<script>
{js.replace("</script", "<\\/script")}
</script>
</body>
</html>
"""
import base64
icon_uri = "data:image/png;base64," + base64.b64encode((root / "icon.png").read_bytes()).decode()
logo_uri = "data:image/png;base64," + base64.b64encode((root / "logo.png").read_bytes()).decode()
page = re.sub(r'src="logo\.png(\?v=[\w.-]+)?"', f'src="{logo_uri}"', page)
out = root / "dist"; out.mkdir(exist_ok=True)
(out / "demo.html").write_text(page)
print("wrote", out / "demo.html", len(page), "bytes")
