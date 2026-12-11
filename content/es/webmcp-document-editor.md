---
title: 'Editor de documentos con WebMCP — los agentes de IA del navegador pueden usarlo'
description: 'Los agentes del navegador abren, leen, convierten y exportan documentos localmente con WebMCP. El agente controla el uso posterior de los datos.'
eyebrow: Para agentes del navegador · WebMCP
h1: Un editor de documentos que los agentes del navegador sí pueden usar
lead: Este editor registra herramientas **WebMCP**, de modo que un agente de IA que se ejecute en tu navegador puede abrir, leer, convertir y exportar documentos llamándolas, en lugar de intentar hacer clic en una interfaz pensada para personas.
cta: Abrir el editor →
ctaHref: /es/
ogDescription: 'Los agentes del navegador abren, leen, convierten y exportan documentos localmente con WebMCP. El agente controla el uso posterior de los datos.'
breadcrumb: webmcp-document-editor
howTo: Cómo dejar que un agente de IA del navegador trabaje con tus documentos
appDescription: 'Los agentes del navegador abren, leen, convierten y exportan documentos localmente con WebMCP. El agente controla el uso posterior de los datos.'
---

## Cómo funciona

1. Usa un navegador que ofrezca la API WebMCP (Chrome, dentro de su prueba de origen).
2. Abre **el editor** como una pestaña normal: las herramientas solo se registran en la página de nivel superior.
3. Pide al agente de IA de tu navegador que abra, lea, convierta o exporte un documento.
4. Las herramientas WebMCP editan y convierten localmente, pero un agente del navegador puede recibir texto o archivos exportados y enviarlos a su propio servicio de IA. Revisa su política de datos antes de compartir contenido confidencial.

Para un agente de IA, la mayoría de las aplicaciones web son opacas. Ve una página de botones y tiene que adivinar cuál convierte un archivo, y luego confiar en que el clic haya acertado. WebMCP — una propuesta del W3C Web Machine Learning Community Group — permite a una página saltarse eso por completo declarando lo que sabe hacer como herramientas estructuradas y llamables, con entradas tipadas. Este editor declara trece.

open_document_url, open_document_buffer, create_document, save_document, get_document_text, get_range, get_presentation_text, get_pdf_text, get_pdf_measurements, manage_pdf_measurements, get_selection, set_readonly, get_document_state. Las herramientas WebMCP editan y convierten localmente, pero un agente del navegador puede recibir texto o archivos exportados y enviarlos a su propio servicio de IA. Revisa su política de datos antes de compartir contenido confidencial.

Desactivado por defecto · Solo este navegador. [Cómo usarlo](/es/ai-document-assistant). La aplicación anfitriona puede recibir archivos exportados y subirlos según su propia política.

Hay dos límites deliberados. Las herramientas solo se registran cuando el editor es la página de nivel superior: un iframe de otro origen necesitaría que la página que lo integra ctrecediera `allow="tools"`, lo que choca con el sentido de la integración, así que los editores integrados se controlan con la API postMessage. Y cada formato expone lo que el motor admite: `get_document_text` lee documentos de texto, `get_range` lee rangos de celdas, `get_presentation_text` lee texto de diapositivas (sin gráficos, imágenes ni notas) y `get_pdf_text` lee texto seleccionable de una página PDF (sin OCR en escaneos).

## Preguntas frecuentes

### ¿Qué es WebMCP?

Una propuesta del W3C Web Machine Learning Community Group que permite a una página web registrar herramientas estructuradas que un agente de IA del navegador puede llamar directamente, en lugar de tener que interpretar y pulsar la interfaz.

### ¿Qué herramientas registra este editor?

Trece: open_document_url, open_document_buffer, create_document, save_document, get_document_text, get_range, get_presentation_text, get_pdf_text, get_pdf_measurements, manage_pdf_measurements, get_selection, set_readonly y get_document_state. Cubren abrir desde una URL o desde bytes, crear un documento nuevo, exportar o convertir, leer contenido en Word/Excel/PowerPoint/PDF y la selección actual, alternar el modo de solo lectura e informar del estado actual.

### ¿Qué navegadores lo admiten?

WebMCP está disponible en Chrome tras una prueba de origen. Firefox y Safari no han anunciado soporte. Donde la API no existe, no se registra nada y nada cambia.

### ¿Se sube mi documento cuando un agente trabaja con él?

Las herramientas WebMCP editan y convierten localmente, pero un agente del navegador puede recibir texto o archivos exportados y enviarlos a su propio servicio de IA. Revisa su política de datos antes de compartir contenido confidencial.

### ¿Puede un agente leer el contenido de mi documento?

Sí. Usa get_document_text en documentos de texto, get_range en hojas de cálculo, get_presentation_text en presentaciones, get_pdf_text en páginas PDF con texto seleccionable y get_selection para la selección actual, todo sin exportar antes.

### ¿Funciona cuando el editor está integrado en otro sitio?

No, por diseño. Las herramientas solo se registran en la página de nivel superior. Los editores integrados se controlan con la Embed API por postMessage.

### ¿Puede un agente convertir un archivo a PDF?

Sí. save_document acepta un formato de destino, así que un agente puede abrir un DOCX, XLSX o PPTX y exportar un PDF, todo en el dispositivo.

### ¿Necesito una cuenta o una clave de API?

Las herramientas WebMCP no necesitan cuenta ni clave de API. La apertura, edición y conversión básicas se ejecutan localmente en el navegador sin exigir subir el documento. Desactivado por defecto · Solo este navegador. [Cómo usarlo](/es/ai-document-assistant). La aplicación anfitriona puede recibir archivos exportados y subirlos según su propia política.
