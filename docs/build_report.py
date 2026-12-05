"""Build the implementation report from prose, source files and verified evidence.

Run with the bundled Python; DOCX -> PDF/field refresh is a separate Word step.
This is an authoring utility, not a dependency of the Node.js assistant.
"""
from pathlib import Path
from datetime import datetime
from io import BytesIO
import json,re,textwrap
from docx import Document
from docx.shared import Inches,Pt,RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from PIL import Image,ImageDraw,ImageFont

PROJECT=Path(__file__).resolve().parents[1]
ROOT=PROJECT.parent
WORK=ROOT/'work/segunda-parte';ASSETS=WORK/'report-assets';ASSETS.mkdir(exist_ok=True)
OUT=ROOT/'outputs/Reporte_Automatizacion_Docker_Login_Action.docx'
facts_path=WORK/'report-facts.json'
facts=json.loads(facts_path.read_text(encoding='utf8')) if facts_path.exists() else {}
FONT='C:/Windows/Fonts/arial.ttf';BOLD='C:/Windows/Fonts/arialbd.ttf';MONO='C:/Windows/Fonts/consola.ttf'

def flow(name,title,labels,note):
    w=1700;h=670 if len(labels)>4 else 410
    im=Image.new('RGB',(w,h),'#f3f7f5');dr=ImageDraw.Draw(im)
    dr.text((45,25),title,font=ImageFont.truetype(BOLD,40),fill='#174c47')
    cols=3 if len(labels)>4 else len(labels);bw=(w-100-(cols-1)*30)//cols
    for i,label in enumerate(labels):
        row=i//cols;col=i%cols
        if row%2:col=cols-col-1
        x=45+col*(bw+30);y=110+row*220
        dr.rounded_rectangle((x,y,x+bw,y+180),radius=15,fill='#e0ece8',outline='#4a7770',width=3)
        dr.text((x+18,y+12),str(i+1),font=ImageFont.truetype(BOLD,34),fill='#a06b20')
        for k,line in enumerate(textwrap.wrap(label,25 if cols==3 else 19)):
            dr.text((x+18,y+65+k*34),line,font=ImageFont.truetype(FONT,28),fill='#173a35')
    for k,line in enumerate(textwrap.wrap(note,100)):
        dr.text((45,h-75+k*28),line,font=ImageFont.truetype(FONT,23),fill='#37564e')
    p=ASSETS/(name+'.png');im.save(p);return p

def snippet(name,title,path,maxlines=24):
    raw=(PROJECT/path).read_text(encoding='utf8').splitlines()
    lines=[]
    for i,line in enumerate(raw[:maxlines],1):
        for j,s in enumerate(textwrap.wrap(line,112,replace_whitespace=False,drop_whitespace=False) or ['']):
            lines.append((f'{i:02} ' if j==0 else '   ')+s)
    im=Image.new('RGB',(1800,105+len(lines)*29),'#172a33');dr=ImageDraw.Draw(im)
    dr.text((35,25),title,font=ImageFont.truetype(BOLD,30),fill='white')
    font=ImageFont.truetype(MONO,22)
    for i,line in enumerate(lines):dr.text((35,85+i*29),line,font=font,fill='#d8e9e4')
    p=ASSETS/(name+'.png');im.save(p);return p

figures={
2:[(flow('ci-cd','Dos workflows y una revisión identificada',['CI: pruebas sin publicar','CD: exige CI del mismo commit','Build y prueba candidata','Login y push de esa imagen','Otro job: pull por digest','Compose, observaciones y cierre'],'Diagrama del diseño. Los enlaces y resultados de ejecución se conservan como evidencia independiente.'),'Separación de CI y CD. El flujo de entrega verifica la revisión aceptada y conserva la identidad de la imagen.')],
3:[(flow('agente','Propuesta revisable del asistente local',['Elegir carpeta y contexto permitido','Gemini solicita herramientas limitadas','Preguntas y datos confirmados','Plantillas y validación independiente','Revisión y autorización del usuario','Escritura, respaldos y auditoría'],'El modo offline usa reglas deterministas; no cuenta como una llamada real a Gemini.'),'Recorrido del asistente. El programa controla las herramientas y solicita confirmación antes de escribir.')],
4:[(snippet('prueba-source','Código del mecanismo de control de CI','scripts/ci-gate.js',24),'Fragmento del gate de CD. Compara revisión, rama, origen y resultado; la captura reproduce código, no una ejecución.')],
5:[(flow('imagen','Identidad de la imagen durante la entrega',['Construir candidato local','Comprobar respuesta HTTP','Login y push sin reconstruir','Conservar digest remoto'],'El commit identifica el origen; la identidad local y el digest remoto describen objetos y contextos diferentes.'),'Construcción y distribución del candidato. El login prepara la autenticación y el push realiza la publicación.')],
6:[(flow('supervision','Ejecución temporal y observaciones',['Pull por digest y Compose','Doce solicitudes con tiempos','Criterio nominal y aviso crítico','Guardar registros y cerrar'],'Las doce respuestas deben ser favorables para el nominal; tres fallos consecutivos determinan prioridad crítica.'),'Supervisión temporal. Las observaciones, los avisos y la cobertura se registran por separado.')],
7:[(flow('mantenimiento','De un fallo observado a su regresión',['Entrada ficticia de prueba','Esperado: bloquear lectura','Observado: lectura permitida','Corrección y regresión'],'La incidencia real de lectura se diferencia del escenario inicial M01 de coherencia de puertos.'),'Mantenimiento de la barrera de lectura. La reproducción utiliza datos ficticios y conserva resultados anteriores y posteriores.')],
}

d=Document();sec=d.sections[0]
sec.page_width=Inches(8.5);sec.page_height=Inches(11)
sec.left_margin=sec.right_margin=Inches(.85);sec.top_margin=sec.bottom_margin=Inches(.8)
for s in d.styles:
    if hasattr(s,'font'):s.font.name='Arial Narrow'
normal=d.styles['Normal'];normal.font.size=Pt(12);normal.paragraph_format.line_spacing=1.15;normal.paragraph_format.space_after=Pt(7)
for name,size in [('Heading 1',16),('Heading 2',14),('Heading 3',12)]:
    st=d.styles[name];st.font.size=Pt(size);st.font.color.rgb=RGBColor.from_string('174C47');st.paragraph_format.keep_with_next=True
d.styles['Caption'].font.size=Pt(10)
foot=sec.footer.paragraphs[0];foot.alignment=1
field=OxmlElement('w:fldSimple');field.set(qn('w:instr'),'PAGE');foot._p.append(field)

def p(text,style=None):
    # Markdown emphasis/code delimiters are not copied into Word prose.
    text=re.sub(r'\*\*([^*]+)\*\*',r'\1',text).replace('`','')
    text=re.sub(r'\[([^\]]+)\]\(([^)]+)\)',r'\1 (\2)',text)
    return d.add_paragraph(text,style)

def table(rows):
    t=d.add_table(rows=1,cols=len(rows[0]));t.autofit=False
    for i,row in enumerate(rows):
        cells=t.rows[0].cells if i==0 else t.add_row().cells
        for j,value in enumerate(row):
            cells[j].text=value
            for pa in cells[j].paragraphs:
                pa.paragraph_format.space_after=Pt(4)
                for r in pa.runs:r.font.size=Pt(10.5);r.bold=i==0
            tcPr=cells[j]._tc.get_or_add_tcPr();sh=OxmlElement('w:shd');sh.set(qn('w:fill'),'174C47' if i==0 else 'F2EDE2' if j==0 else 'FFFFFF');tcPr.append(sh)
            if i==0:
                for r in cells[j].paragraphs[0].runs:r.font.color.rgb=RGBColor(255,255,255)
        if i==0:
            flag=OxmlElement('w:tblHeader');t.rows[0]._tr.get_or_add_trPr().append(flag)
    d.add_paragraph()

def evidence_section():
    d.add_heading('Resultados registrados en la implementación',2)
    if not facts:
        p('El inventario técnico todavía no se ha consolidado. No se atribuyen aquí ejecuciones externas pendientes.');return
    rows=[['Elemento','Resultado observado']]
    for label,key in [('Repositorio','repositoryUrl'),('Revisión de código','commit')]:
        if facts.get(key):rows.append([label,str(facts[key])])
    for label,key in [('Pruebas','tests'),('CI','ci'),('CD','cd'),('Imagen publicada','image'),('Gemini','gemini')]:
        item=facts.get(key)
        if item:rows.append([label,json.dumps(item,ensure_ascii=False)])
    table(rows)
    for note in facts.get('notes',[]):p(str(note))
    p('Los identificadores y enlaces permiten consultar los registros originales. Una cifra de pruebas se relaciona con su revisión; una corrección posterior necesita una ejecución propia.')
    before=WORK/'maintenance-before.json'
    if before.exists():
        payload=json.loads(before.read_text(encoding='utf8'))
        table([['Caso de mantenimiento','Esperado','Observado antes','Resultado']]+[[x['case'],x['expected'],x['actual'],'Fallo detectado' if not x['passed'] else 'Aprobado'] for x in payload['cases']])

p('Universidad Tecnológica de Ciudad Juárez').alignment=1
p('Proyecto de automatización','Title').alignment=1
p('Asistente para preparar aplicaciones con Docker','Subtitle').alignment=1
p('Proyecto asignado: Docker Login Action').alignment=1
for text in ['Alumno: Ramírez Carmona Roberto','Grupo: IDSM41','Profesor: Elizondo Luna Francisco Javier','Diciembre de 2026']:p(text).alignment=1
p('Implementación, pruebas, integración y entrega con CI y CD separados.').alignment=1
d.add_page_break();p('Índice','Title')
toc=d.add_paragraph();r=OxmlElement('w:r');begin=OxmlElement('w:fldChar');begin.set(qn('w:fldCharType'),'begin');r.append(begin);toc._p.append(r)
r=OxmlElement('w:r');inst=OxmlElement('w:instrText');inst.text=' TOC \\o "1-2" \\h \\z ';r.append(inst);toc._p.append(r)
r=OxmlElement('w:r');end=OxmlElement('w:fldChar');end.set(qn('w:fldCharType'),'end');r.append(end);toc._p.append(r)
d.add_page_break()
source=(PROJECT/'docs/SEGUNDA_PARTE.md').read_text(encoding='utf8').splitlines()
body=False;code=False;rows=[];section=None;fig_no=0
def flush_table():
    global rows
    if rows:table(rows);rows=[]
def flush_figures():
    global fig_no
    for path,caption in figures.get(section,[]):
        fig_no+=1
        ip=d.add_paragraph();ip.paragraph_format.keep_with_next=True;ip.add_run().add_picture(str(path),width=Inches(6.6))
        p(f'Figura {fig_no}. {caption} Elaboración propia a partir del código y del alcance del proyecto.','Caption')
for line in source:
    if line.startswith('## 1. '):body=True
    if not body:continue
    if line.startswith('```'):
        flush_table();code=not code;continue
    if code:continue
    if line.startswith('|'):
        if not re.match(r'^\|[\s:|-]+\|$',line):rows.append([x.strip() for x in line.strip('|').split('|')])
        continue
    flush_table()
    if line.startswith('## '):
        flush_figures()
        title=line[3:];m=re.match(r'(\d+)\.',title);section=int(m[1]) if m else None
        d.add_heading(title,1)
        if section==9:evidence_section()
        continue
    if not line.strip():continue
    if line.startswith('**Figura '):continue
    if line.startswith('### '):d.add_heading(line[4:],2)
    elif line.startswith('- '):p(line[2:],'List Bullet')
    else:p(line)
flush_table();flush_figures()
settings=d.settings.element;update=OxmlElement('w:updateFields');update.set(qn('w:val'),'true');settings.append(update)
d.core_properties.title='Automatización con Docker Login Action';d.core_properties.subject='Implementación y evidencia de CI/CD separados'
d.save(OUT);print(OUT)
