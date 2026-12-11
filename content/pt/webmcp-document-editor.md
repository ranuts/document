---
title: 'Editor de documentos com WebMCP — agentes de IA do navegador conseguem usá-lo'
description: 'Agentes do navegador abrem, leem, convertem e exportam documentos localmente com WebMCP. O agente decide o compartilhamento posterior dos dados.'
eyebrow: Para agentes do navegador · WebMCP
h1: Um editor de documentos que agentes do navegador conseguem usar de verdade
lead: Este editor registra ferramentas **WebMCP**, então um agente de IA rodando no seu navegador pode abrir, ler, converter e exportar documentos chamando-as — em vez de tentar clicar numa interface feita para pessoas.
cta: Abrir o editor →
ctaHref: /pt/
ogDescription: 'Agentes do navegador abrem, leem, convertem e exportam documentos localmente com WebMCP. O agente decide o compartilhamento posterior dos dados.'
breadcrumb: webmcp-document-editor
howTo: Como deixar um agente de IA do navegador trabalhar com seus documentos
appDescription: 'Agentes do navegador abrem, leem, convertem e exportam documentos localmente com WebMCP. O agente decide o compartilhamento posterior dos dados.'
---

## Como funciona

1. Use um navegador que ofereça a API WebMCP (Chrome, no origin trial).
2. Abra **o editor** como uma aba normal — as ferramentas só são registradas na página de nível superior.
3. Peça ao agente de IA do seu navegador para abrir, ler, converter ou exportar um documento.
4. As ferramentas WebMCP editam e convertem localmente, mas um agente do navegador pode receber texto ou arquivos exportados e enviá-los ao seu próprio serviço de IA. Confira a política de dados do agente antes de compartilhar conteúdo confidencial.

Para um agente de IA, a maioria dos apps web é opaca. Ele vê uma página de botões e precisa adivinhar qual converte um arquivo, torcendo para o clique acertar. O WebMCP — uma proposta do W3C Web Machine Learning Community Group — permite que uma página pule isso por completo, declarando o que sabe fazer como ferramentas estruturadas e chamáveis, com entradas tipadas. Este editor declara treze delas.

open_document_url, open_document_buffer, create_document, save_document, get_document_text, get_range, get_presentation_text, get_pdf_text, get_pdf_measurements, manage_pdf_measurements, get_selection, set_readonly, get_document_state. As ferramentas WebMCP editam e convertem localmente, mas um agente do navegador pode receber texto ou arquivos exportados e enviá-los ao seu próprio serviço de IA. Confira a política de dados do agente antes de compartilhar conteúdo confidencial.

Desativado por padrão · Só este navegador. [Como usar](/pt/ai-document-assistant). O app que incorpora o editor pode receber arquivos exportados e enviá-los conforme sua própria política.

Há dois limites deliberados. As ferramentas só são registradas quando o editor é a página de nível superior — um iframe de outra origem exigiria que a página incorporadora concedesse `allow="tools"`, o que conflita com o sentido da incorporação, então editores incorporados são controlados pela API postMessage. E cada formato expõe o que o motor suporta: `get_document_text` lê documentos de texto, `get_range` lê células de planilha, `get_presentation_text` lê texto dos slides (sem gráficos, imagens ou notas) e `get_pdf_text` lê texto selecionável de uma página PDF (sem OCR em digitalizações).

## Perguntas frequentes

### O que é WebMCP?

Uma proposta do W3C Web Machine Learning Community Group que permite a uma página registrar ferramentas estruturadas que um agente de IA do navegador pode chamar diretamente, em vez de ter que interpretar e clicar na interface.

### Quais ferramentas este editor registra?

Treze: open_document_url, open_document_buffer, create_document, save_document, get_document_text, get_range, get_presentation_text, get_pdf_text, get_pdf_measurements, manage_pdf_measurements, get_selection, set_readonly e get_document_state. Elas cobrem abrir a partir de uma URL ou de bytes, criar um documento novo, exportar ou converter, ler conteúdo em Word/Excel/PowerPoint/PDF e a seleção atual, alternar somente leitura e informar o estado atual.

### Quais navegadores dão suporte?

O WebMCP está disponível no Chrome atrás de um origin trial. Firefox e Safari não anunciaram suporte. Onde a API não existe, nada é registrado e nada muda.

### Meu documento é enviado quando um agente trabalha nele?

As ferramentas WebMCP editam e convertem localmente, mas um agente do navegador pode receber texto ou arquivos exportados e enviá-los ao seu próprio serviço de IA. Confira a política de dados do agente antes de compartilhar conteúdo confidencial.

### Um agente pode ler o conteúdo do meu documento?

Sim. Use get_document_text para documentos de texto, get_range para intervalos de planilha, get_presentation_text para slides, get_pdf_text para texto selecionável de uma página PDF e get_selection para a seleção atual — tudo sem exportar antes.

### Funciona quando o editor está incorporado em outro site?

Não, por design. As ferramentas só são registradas na página de nível superior. Editores incorporados são controlados pela Embed API por postMessage.

### Um agente pode converter um arquivo em PDF?

Sim. save_document recebe um formato de destino, então um agente pode abrir um DOCX, XLSX ou PPTX e exportar um PDF, tudo no dispositivo.

### Preciso de conta ou de uma chave de API?

As ferramentas WebMCP não exigem conta nem chave de API. A abertura, edição e conversão básicas rodam localmente no navegador sem exigir o envio do documento. Desativado por padrão · Só este navegador. [Como usar](/pt/ai-document-assistant). O app que incorpora o editor pode receber arquivos exportados e enviá-los conforme sua própria política.
