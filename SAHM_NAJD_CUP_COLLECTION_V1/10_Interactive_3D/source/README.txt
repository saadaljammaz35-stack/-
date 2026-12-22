SAHM - Roots of Najd : 3D cup viewer, readable source
-----------------------------------------------------
index.html      page template ({{...}} marks are filled when the single file is built)
app.js          the viewer itself: cup geometry, materials, lighting, controls, screenshot
three-entry.js  the parts of three.js r188 that are used (MIT licence, see THREE_LICENSE.txt)

The finished viewer is ../SAHM_Cup_Viewer.html : one file, works offline, no server and no network requests.
The artwork on the cup is drawn from the same vector paths as the print files (inside the page as data).
