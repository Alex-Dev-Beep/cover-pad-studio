# CoverPad Studio

Editor local de carátulas cuadradas. Genera un lienzo de 1078 × 1434 px con la carátula de 1078 × 1078 y 356 px de bandas difuminadas. Incluye el script independiente `cover_pad.py`.

## Usar la web

Abre `index.html` en un navegador moderno o visita la publicación de GitHub Pages. Selecciona archivos, una carpeta o arrástralos al área de carga. Elige la posición de la portada, ajusta el desenfoque, la franja de muestreo, la transición, el oscurecimiento y la desaturación. Elige PNG o JPG y descarga la imagen o un ZIP del lote.

La posición **Arriba** añade 356 px abajo. **Centro** añade 178 px a cada lado. **Abajo** añade 356 px arriba. La carátula conserva sus 1078 × 1078 px en las tres posiciones.

Las imágenes se procesan en el navegador y no se suben. La web no utiliza bibliotecas externas. Tras la primera visita por HTTPS, el navegador puede guardar la aplicación para usarla sin conexión. También puedes descargar el repositorio y abrir `index.html` directamente. La selección de carpetas depende del navegador.

La versión web usa una implementación de LANCZOS y una aproximación gaussiana mediante tres filtros de caja con bordes reflejados. Para limitar la memoria, las imágenes de más de 4096 px de lado se prefiltran antes de LANCZOS. La salida web puede diferir ligeramente de Pillow por el decodificador, la interpolación y el codificador del navegador.

La web intenta conservar perfiles ICC RGB de JPEG, PNG y WebP. PNG con ICC requiere `CompressionStream` y `DecompressionStream`. Para perfiles no RGB, o si el navegador no permite conservarlos, se avisa cuando corresponda. La conversión de color y la precisión dependen del navegador. Para control completo del perfil y de la salida, utiliza el script Python. JPG no admite transparencia y la web rechaza esa exportación cuando hay píxeles transparentes.

## Script Python

Requiere Python 3.10+, Pillow y NumPy instalados.

```bash
python cover_pad.py input.jpg -o output.png
python cover_pad.py --input caratulas --output resultados --format jpg --quality 98
python cover_pad.py input.png -o output.png --blur 65 --band 36 --darken 0.08 --desaturate 0.05
python cover_pad.py input.jpg -o output.png --position bottom
```

Usa `--position top`, `center` o `bottom`. Por defecto se usa `center`. Ejecuta `python cover_pad.py --help` para consultar las opciones. El script conserva el ICC original cuando el formato lo admite. Un CMYK con ICC se convierte a sRGB al exportar a PNG.

## Publicar con GitHub Pages

1. Crea un repositorio en GitHub, por ejemplo `cover-pad-studio`. Para GitHub Free, utiliza un repositorio público.
2. Sube **el contenido de esta carpeta** a la raíz del repositorio. `index.html` debe quedar en la raíz, junto con `app.js`, `styles.css`, `sw.js`, `mark.svg`, `cover_pad.py`, `.nojekyll` y este README.
3. En el repositorio abre **Settings → Pages**.
4. En **Build and deployment**, selecciona **Deploy from a branch**.
5. Selecciona la rama `main` y la carpeta `/(root)`. Pulsa **Save**.
6. Espera a que termine la publicación. La dirección habitual es `https://TU_USUARIO.github.io/cover-pad-studio/`. GitHub muestra el enlace en la sección Pages.

Pages publica archivos estáticos. El procesamiento web se ejecuta en JavaScript en el navegador. El archivo Python se ofrece como descarga.

Si cambias los archivos de la aplicación, incrementa la versión de `CACHE` en `sw.js` para actualizar la copia sin conexión.

Documentación oficial

- https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site
- https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site
