import type { Messages } from './en.ts';

export const es: Messages = {
  'app.name': 'Entrisa',
  'home.signup': 'Empezar la prueba gratis',
  'home.login': 'Iniciar sesión',
  'app.tagline': 'Cumplimiento de visitantes y contratistas para plantas, almacenes y obras.',
  'language.switchTo': 'English',
  'common.continue': 'Continuar',
  'common.back': 'Atrás',
  'common.optional': 'opcional',
  'common.loading': 'Cargando…',
  'common.retry': 'Intentar de nuevo',
  'common.required': 'Obligatorio',
  'onDemand.failed': 'Esta pantalla no se cargó. Revise su señal e inténtelo de nuevo.',
  'entry.chooseType': '¿Qué le trae por aquí?',
  'entry.notFound.title': 'Este código QR no está activo',
  'entry.notFound.body': 'Pida ayuda al personal del sitio para registrarse.',
  'entry.loadFailed': 'No pudimos cargar el formulario. Revise su conexión e intente de nuevo.',
  // When this page cannot load or send within 8 seconds (decision 0072).
  // es: needs a native read
  'fallback.default':
    'Por favor escriba su nombre en la hoja de papel de la recepción. Nosotros lo agregaremos.',
  // es: needs a native read
  'fallback.call': 'Llamar al {phone}',
  // es: needs a native read
  'fallback.slowSend': 'Todavía se está enviando. Está tardando más de lo normal.',
  'entry.alreadySignedIn': 'Ya está registrado aquí.',
  'entry.viewPass': 'Ver mi pase',
  'entry.someoneElse': 'Registrar a otra persona',
  'details.title': 'Sus datos',
  'details.firstName': 'Nombre',
  'details.lastName': 'Apellido',
  'details.email': 'Correo electrónico',
  'step.of': 'Paso {n} de {total}',
  'step.first': 'Paso 1',
  'details.emailHint':
    'Con un correo electrónico, quizá no tenga que firmar de nuevo la próxima vez.',
  'details.emailInvalid': 'Revise el correo electrónico.',
  'details.contactLegend': '¿Cómo podemos comunicarnos con usted?',
  'details.contactHint': 'Correo electrónico o celular. Con uno basta.',
  'details.contactRequired': 'Agregue un correo electrónico o un número de celular.',
  'details.phoneInvalid': 'Revise el número de teléfono.',
  'details.phone': 'Teléfono celular',
  'details.company': 'Empresa',
  'details.host': '¿A quién viene a ver?',
  'details.hostNotListed': 'No aparece, o no lo sé',
  'details.notYou': '¿No es {name}? Empezar de nuevo',
  // A returning visitor on their own phone (decision 0081).
  // es: needs a native read
  'welcome.title': 'Hola de nuevo, {name}',
  // es: needs a native read
  'welcome.same': '¿La misma empresa y la misma persona a quien visita que la última vez?',
  // es: needs a native read
  'welcome.sameDetails': '¿Los mismos datos que la última vez?',
  // es: needs a native read
  'welcome.as': 'Viene como',
  // es: needs a native read
  'welcome.change': '¿Algo cambió? Editar',
  // es: needs a native read
  'welcome.signIn': 'Registrar entrada',
  // es: needs a native read
  'welcome.newTitle': 'También esta vez',
  // es: needs a native read
  'welcome.sign': 'Lea y firme: {title}',
  // es: needs a native read
  'welcome.document': 'Agregue una copia vigente: {document}',
  'questions.title': 'Algunas preguntas',
  'questions.yes': 'Sí',
  'questions.no': 'No',
  'questions.answerThis': 'Por favor responda esta pregunta.',
  'document.insurance.title': 'Certificado de seguro',
  'document.insurance.intro': 'Tome una foto de su certificado de seguro o elija el PDF.',
  'document.file': 'Foto o PDF del certificado',
  // es: needs a native read
  'document.chooseFile': 'Elegir archivo',
  // es: needs a native read
  'document.noFile': 'Ningún archivo elegido',
  'document.fileRequired': 'Agregue una foto o un PDF del certificado.',
  'document.fileTooLarge':
    'Ese archivo es demasiado grande. Tome una foto o elija un PDF más pequeño.',
  'document.fileUnreadable': 'No se pudo leer ese archivo. Tome una foto en su lugar.',
  'document.expiresOn': 'Fecha de vencimiento',
  'document.expiresOnHint': 'El último día que cubre el certificado, como aparece impreso.',
  'document.expiresOnRequired': 'Escriba la fecha de vencimiento.',
  'document.expiredWarn':
    'Esta fecha ya pasó. Puede continuar; el personal del sitio verá que está vencido.',
  'document.expiredBlock':
    'Esta fecha ya pasó. Este sitio necesita un certificado vigente antes de que entre.',
  'document.onFile': 'Tenemos su certificado registrado. Es válido hasta el {date}.',
  'document.onFileExpired':
    'El certificado que tenemos registrado venció el {date}. Agregue el vigente.',
  'document.useOnFile': 'Continuar con el que está guardado',
  'document.replace': 'Agregar un certificado nuevo',
  'document.skip': 'No lo tengo conmigo',
  // es: needs a native read
  'document.preparingQueued': 'Preparando su archivo. Seguirá en cuanto esté listo.',
  'document.capReached':
    'Este sitio no puede recibir más archivos hoy. Continúe sin él: el personal verá que usted tiene uno y quizás le pida verlo.',
  'document.continueWithout': 'Continuar sin él',
  'document.capSeeStaff':
    'Este sitio no puede recibir más archivos hoy. Hable con el personal para terminar de registrarse.',
  'kiosk.done.title': 'Su registro está listo, {name}',
  'kiosk.done.hostTold': '{host} ya sabe que usted está aquí.',
  'kiosk.done.button': 'Listo',
  'entry.inactive': 'Este registro todavía no está activado. Pregunte en el sitio.',
  'blocked.back': 'Volver y cambiar mi respuesta',
  'demo.banner': 'Demostración: use datos inventados. Todo se borra cada noche.',
  'demo.documentStep':
    'En un registro real, el contratista toma aquí una foto de su certificado de seguro. En la demostración se omite.',
  'demo.tryAgain': 'Intentar de nuevo',
  'demo.busy':
    'La demostración está ocupada en este momento. Vuelva a intentarlo mañana o comience una prueba gratuita.',
  'demo.passTitle': 'Eso es lo que ven sus visitantes.',
  'demo.startTrial': 'Comience su prueba gratuita',
  'demo.backHome': 'Volver a entrisa.com',
  'agreement.typeName': 'Escriba su nombre completo para firmar',
  'agreement.nameRequired': 'Escriba su nombre completo.',
  'agreement.draw': 'Firme aquí',
  'agreement.scrollHint': 'Desplácese para leerlo todo',
  'agreement.drawHint': 'Use su dedo o un lápiz digital.',
  'agreement.clear': 'Borrar',
  'agreement.typedOnly': 'No puedo dibujar una firma. Firmar solo con mi nombre escrito.',
  'agreement.drawingRequired': 'Dibuje su firma, o elija firmar solo con su nombre escrito.',
  // es: needs a native read
  'agreement.formOf': 'Formulario {n} de {total}',
  // es: needs a native read
  'agreement.previousSaved': 'Firmado: {title}. Su firma está guardada.',
  'agreement.sign': 'Acepto y firmo',
  'agreement.alreadySigned': 'Ya firmó {title} (el {date}).',
  'agreement.view': 'Ver',
  'agreement.changed': 'Un acuerdo se acaba de actualizar. Por favor léalo de nuevo.',
  'returning.checking': 'Revisando sus registros…',
  'returning.failedTitle': 'Sus acuerdos firmados',
  'returning.failed':
    'No pudimos revisar sus acuerdos firmados en este momento. Espere un momento e inténtelo de nuevo.',
  'signIn.submitting': 'Registrando su entrada…',
  'signIn.failed': 'No se pudo completar el registro. Por favor intente de nuevo.',
  'signIn.tooManyUploads':
    'Este sitio no puede recibir más documentos hoy. Muestre su certificado a la persona que viene a ver o inténtelo de nuevo mañana.',
  'signIn.rateLimited': 'Demasiados intentos. Espere un minuto e intente de nuevo.',
  'blocked.title': 'Por favor no entre todavía',
  'blocked.contact': 'Comuníquese con su anfitrión o con la recepción.',
  // ── Archivos enviados directamente al almacén (decisión 0058) ──
  // Spanish below needs a native speaker's read; it has not had one.
  'upload.preparing': 'Preparando el archivo…',
  'upload.uploading': 'Subiendo… {percent}%',
  'upload.saved': 'Guardado',
  'upload.failed': 'No se envió',
  'upload.retry': 'Reintentar',
  'upload.failedNetwork': 'El archivo no se envió. Revise su señal y toque Reintentar.',
  'upload.waitTitle': 'Guardando su documento',
  'upload.waitBody': 'Este sitio necesita su documento antes de que entre. Tarda un momento.',
  'upload.cancel': 'Cancelar',
  'upload.cancelled': 'Se detuvo el envío del documento. Toque Continuar para intentarlo de nuevo.',
  'upload.storageUnavailable':
    'No pudimos guardar su documento. Inténtelo de nuevo o pida a su anfitrión que le deje entrar.',
  'upload.confirmTitle': 'Sus documentos',
  'upload.received': 'Recibido',
  'upload.waiting': 'Esperando la carga',
  'upload.kind.insurance': 'Certificado de seguro',
  'pass.title': 'Pase de visitante',
  'pass.now': 'Ahora',
  'pass.signedIn': 'Entrada',
  'pass.visiting': 'Visita a',
  'pass.signOut': 'Registrar salida',
  'pass.confirmSignOut': 'Sí, registrar mi salida',
  'pass.cancel': 'Cancelar',
  'pass.signingOut': 'Registrando salida…',
  'pass.signedOut': 'Salida registrada',
  'pass.signedOutBody': 'Gracias por su visita. Puede cerrar esta página.',
  'pass.keep':
    'Guarde esta página, o escanee el código QR de nuevo, para registrar su salida al irse.',
  'entrisaLink.text': 'Registro de visitantes con Entrisa',
  'entrisaLink.newTab': '(se abre en una pestaña nueva)',
  'pass.invalid': 'Este pase no es válido.',
  'pass.ended': 'Este pase ha vencido',
  'pass.endedBody':
    'Los pases dejan de funcionar 24 horas después de registrar su salida. Para volver a visitarnos, escanee el código QR en el sitio.',
  // The pass's color and word, which change each day (decision 0081).
  // es: needs a native read
  'pass.dayColor': 'Color del día',
  // es: needs a native read
  'pass.color.blue': 'Azul',
  // es: needs a native read
  'pass.color.green': 'Verde',
  // es: needs a native read
  'pass.color.purple': 'Morado',
  // es: needs a native read
  'pass.color.red': 'Rojo',
  // es: needs a native read
  'pass.color.orange': 'Naranja',
  // es: needs a native read
  'pass.color.teal': 'Turquesa',
  // es: needs a native read
  'pass.color.brown': 'Café',
  'notFound.title': 'Página no encontrada',
  'names.noLinks': 'Los nombres no pueden contener direcciones web.',
  'entry.booking': 'Reserva {code} · {time} {kind}',
  'entry.bookingCode': 'Código de reserva (si tiene uno)',
  'entry.bookingKind.delivery': 'Entrega',
  'entry.bookingKind.pickup': 'Recogida',
  'entry.bookingKind.visit': 'Visita',
  'pass.booked': 'Reservado {time} · {code}',
  'pass.bookedAt': 'Reservado {time}',
};
