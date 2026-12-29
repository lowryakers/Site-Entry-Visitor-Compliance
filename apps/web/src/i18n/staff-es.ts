import type { StaffMessages } from './staff-en.ts';

export const staffEs: StaffMessages = {
  'nav.onSite': 'En el sitio',
  'nav.log': 'Registro de visitas',
  'nav.qr': 'Código QR',
  'nav.signOut': 'Cerrar sesión',
  // The phone menu's button (820px and under), the public site's word.
  'nav.menu': 'Menú',
  'signup.title': 'Configure su sitio',
  'signup.trial': 'Prueba gratuita de {days} días. Cancele cuando quiera.',
  'signup.intro': 'Toma unos minutos. Le enviaremos un enlace por correo para confirmar.',
  // es: needs a native read
  'signup.referred':
    'Recomendado por otro sitio de Entrisa. Ambos reciben un mes gratis después de su primer pago.',
  'signup.company': 'Nombre de la empresa',
  'signup.location': 'Nombre del sitio',
  'signup.defaultLocation': 'Sitio principal',
  'signup.locationHint': 'Por ejemplo: Planta principal, o el nombre de la calle.',
  'signup.timezone': 'Zona horaria',
  'signup.timezoneUnknown': 'Elija su zona horaria de la lista.',
  'signup.unavailable.before': 'El registro no está disponible por el momento. Escriba a',
  'signup.industry': '¿Qué tipo de sitio es?',
  'signup.setup': '¿Cuánto quiere que configuremos?',
  'signup.setup.lean':
    'Solo lo esencial: preguntas de salud, las reglas básicas y un registro firmado',
  'signup.setup.full': 'El paquete completo: todo lo que incluye',
  'signup.setup.hint':
    'En cualquier caso, después puede agregar, cambiar o quitar cualquier pregunta o acuerdo.',
  'signup.name': 'Su nombre',
  'signup.email': 'Su correo de trabajo',
  'signup.submit': 'Crear mi sitio',
  'signup.haveAccount': '¿Ya lo configuró? Entrar',
  'login.title': 'Entrar',
  'login.intro': 'Le enviaremos un enlace por correo. No necesita contraseña.',
  'login.email': 'Correo de trabajo',
  'login.submit': 'Enviarme un enlace para entrar',
  'login.noAccount': '¿Es nuevo? Configure su sitio',
  'signup.charge':
    'Después de su prueba gratuita de {days} días, se cobrará a su método de pago ${monthly} al mes (${yearly} al año si elige el plan anual) por ubicación hasta que cancele. Puede cancelar en cualquier momento en la página de facturación.',
  'signup.legal.before': 'Al empezar su prueba acepta los',
  'signup.legal.terms': 'Términos del servicio (en inglés)',
  'signup.legal.and': 'y la',
  'signup.legal.privacy': 'Política de privacidad (en inglés)',
  'checkEmail.title': 'Revise su correo',
  'checkEmail.body':
    'Si {email} tiene una cuenta, le llegará un enlace para entrar. Funciona una sola vez, durante 15 minutos.',
  'checkEmail.confirm':
    'Enviamos un enlace a {email}. Ábralo para confirmar su correo y entrar. Funciona una sola vez, durante 15 minutos.',
  'checkEmail.resend': 'Enviar el enlace otra vez',
  'checkEmail.sentAgain': 'Enviado otra vez.',
  'checkEmail.resendFailed': 'No se pudo enviar. Revise su conexión e intente de nuevo.',
  'checkEmail.startAgain': '¿Correo equivocado? Empezar de nuevo',
  'checkEmail.from': 'De',
  'checkEmail.subject': 'Asunto',
  'checkEmail.subject.signup': 'Bienvenido: confirme su correo para {company}',
  'checkEmail.subject.login': 'Su enlace para entrar a {company}',
  'checkEmail.openGmail': 'Abrir Gmail',
  'checkEmail.openOutlook': 'Abrir Outlook',
  'checkEmail.newTab': '(se abre en una pestaña nueva)',
  'auth.signingIn': 'Entrando…',
  'auth.invalid.title': 'Este enlace venció o ya se usó',
  'auth.invalid.body': 'Los enlaces para entrar funcionan una sola vez, durante 15 minutos.',
  'auth.requestNew': 'Obtener un enlace nuevo',
  'onSite.title': 'En el sitio ahora',
  'onSite.count': '{n} en el sitio',
  'onSite.empty':
    'No hay nadie en el sitio. Los visitantes aparecen aquí después de escanear su código QR.',
  'onSite.openQr': 'Abrir su código QR',
  'onSite.since': 'Desde las {time}',
  'onSite.print': 'Imprimir lista',
  'onSite.signOut': 'Registrar salida',
  'onSite.confirmSignOut': '¿Registrar la salida de {name}?',
  'onSite.signOutFailed':
    'No se registró la salida de {name}: no se pudo conectar con Entrisa. Inténtelo de nuevo.',
  'onSite.signOutRetry': 'Intentar de nuevo',
  'onSite.signOutDismiss': 'Cerrar',
  'onSite.updated': 'Actualizado a las {time}',
  'log.title': 'Registro de visitas',
  // es: needs a native read
  'log.search': 'Buscar nombre, empresa, anfitrión o correo',
  // es: needs a native read
  'log.views': 'Mostrar',
  // es: needs a native read
  'log.view.all': 'Todas las visitas',
  // es: needs a native read
  'log.view.documents': 'Certificados vencidos o faltantes',
  // es: needs a native read
  'log.view.refused': 'Entradas rechazadas',
  // es: needs a native read
  'log.view.onSite': 'Todavía en el sitio',
  // es: needs a native read
  'log.view.week': 'Esta semana',
  // es: needs a native read
  'log.refused.status': 'No se permitió la entrada',
  // es: needs a native read
  'log.refused.note': 'Una entrada rechazada no es una visita. El motivo nunca se muestra.',
  // es: needs a native read
  'log.refused.none': 'No hay entradas rechazadas.',
  // es: needs a native read
  'log.refused.empty': 'Ninguna entrada rechazada coincide. Pruebe otra búsqueda u otra fecha.',
  'log.from': 'Desde la fecha',
  'log.empty': 'Ninguna visita coincide. Pruebe otra búsqueda u otra fecha.',
  'log.none': 'Todavía no hay visitas. Aparecen aquí después del primer registro.',
  'log.clear': 'Quitar filtros',
  'export.title': 'Registros para un auditor',
  'export.intro': 'Todas las visitas en estas fechas, con las firmas y el texto exacto firmado.',
  'export.from': 'Primer día',
  'export.to': 'Último día',
  'export.pdf': 'Descargar paquete de auditoría (PDF)',
  'export.csv': 'Descargar hoja de cálculo (CSV)',
  // es: needs a native read
  'export.rollCalls': 'Descargar pases de lista (CSV)',
  'export.invalid':
    'Elija una fecha de inicio anterior a la final, con un año como máximo entre ambas.',
  // es: needs a native read (auditor links, decision 0082)
  'share.title': 'Compartir con un auditor',
  'share.intro':
    'Un enlace a los registros de estas fechas que el auditor puede leer, buscar y comprobar, sin poder cambiarlos. Cada apertura queda registrada.',
  'share.until': 'El enlace funciona hasta',
  'share.untilInvalid': 'Elija un día entre hoy y dentro de {max} días.',
  'share.create': 'Crear enlace para auditor',
  'share.made': 'Envíe este enlace al auditor. Solo se muestra ahora.',
  'share.link': 'Enlace para auditor',
  'share.copy': 'Copiar enlace',
  'share.copied': 'Copiado',
  'share.failed': 'No funcionó. Inténtelo de nuevo.',
  'share.active': 'Enlaces que funcionan ahora',
  'share.item': 'Del {from} al {to} · hasta el {until}',
  'share.byOpened': 'Creado por {name} · abierto {n} veces',
  'share.revoke': 'Detener enlace',
  'share.revokeLabel': 'Detener enlace, del {from} al {to}',
  'documents.title': 'Documentos',
  'documents.kind.insurance': 'Certificado de seguro',
  'documents.current': 'Registrado, válido hasta el {date}',
  'documents.expiredOn': 'Venció el {date}',
  'documents.missing': 'No se indicó',
  'documents.open': 'Abrir',
  'documents.add': 'Agregar archivo',
  'documents.addTitle': 'Agregar certificado de seguro',
  'documents.addFile': 'Foto o PDF del certificado',
  'documents.addExpires': 'Fecha de vencimiento',
  'documents.addSave': 'Guardar archivo',
  'documents.addCancel': 'Cancelar',
  // es: needs a native read (decision 0109)
  'documents.reading.unchecked': 'Leído por IA, aún sin revisar',
  // es: needs a native read
  'documents.reading.checked': 'Datos leídos del certificado y revisados',
  // es: needs a native read
  'documents.reading.byUploader': 'Revisado por el contratista el {date}',
  // es: needs a native read
  'documents.reading.byStaff': 'Revisado por {name} el {date}',
  // es: needs a native read
  'documents.reading.review': 'Revisar datos',
  // es: needs a native read
  'documents.reading.expiresOnFile':
    'La visita se rige por la fecha de vencimiento registrada, el {date}. Guardar estos datos no la cambia.',
  // es: needs a native read
  'documents.reading.save': 'Guardar datos',
  // es: needs a native read
  'documents.reading.saved': 'Datos guardados.',
  // es: needs a native read
  'documents.reading.failed':
    'Los datos no se guardaron. Revise su conexión y vuelva a pulsar Guardar datos.',
  // es: needs a native read
  'documents.reading.loadFailed':
    'No se pudieron cargar los datos. Revise su conexión e inténtelo de nuevo.',
  // es: needs a native read
  'documents.reading.close': 'Cerrar',
  'documents.addedLater': 'Agregado después por {name}, {date}. Vigente hasta {expires}.',
  'documents.addedLaterExpired': 'Agregado después por {name}, {date}. Vencido el {expires}.',
  'documents.notGivenAtSignIn': 'No se indicó al registrarse.',
  'documents.notStored':
    'No se guardó: se alcanzó el límite diario de archivos del sitio. Revíselo en persona o agréguelo aquí.',
  'documents.notStoredAtSignIn': 'No se guardó al registrarse (límite diario de archivos).',
  'documents.expiredAtSignIn': 'Vencido al registrarse ({date}).',
  'documents.addFailed': 'No se guardó. Revise el archivo e inténtelo de nuevo.',
  'documents.addNoFile': 'Agregue una foto o un PDF del certificado.',
  'documents.addTooLarge':
    'El archivo es demasiado grande (8 MB como máximo). Tome una foto o elija un PDF más pequeño.',
  'documents.addUnreadable': 'No se pudo leer el archivo. Pruebe con una foto o un PDF.',
  'documents.addNoDate': 'Escriba la fecha de vencimiento.',
  // es: needs a native read
  'documents.addPreparingQueued': 'Preparando el archivo. Se guarda en cuanto esté listo.',
  'documents.flag.expired': 'Seguro vencido',
  'documents.flag.missing': 'Sin seguro registrado',
  'documents.flag.notStored': 'Seguro no guardado: revíselo',
  'documents.flag.current': 'Seguro registrado',
  // ── Archivos enviados directamente al almacén (decisión 0058) ──
  // Spanish below needs a native speaker's read; it has not had one.
  'documents.upload.received': 'Recibido',
  'documents.upload.waiting': 'Esperando la carga',
  'documents.upload.notReceived': 'No recibido',
  'documents.upload.preparing': 'Preparando el archivo…',
  'documents.upload.uploading': 'Subiendo… {percent}%',
  'documents.upload.saved': 'Guardado',
  'documents.upload.failed': 'No se envió',
  'documents.upload.retry': 'Reintentar',
  'documents.upload.failedNetwork':
    'El archivo no se envió. Revise la conexión y toque Reintentar.',
  'documents.flag.waiting': 'Seguro: esperando la carga',
  'documents.flag.notReceived': 'Seguro no recibido',
  'schedule.bolWaiting': 'Conocimiento de embarque: esperando la carga',
  'schedule.bolNotReceived': 'Conocimiento de embarque no recibido',
  'type.documents': 'Documentos',
  'type.askInsurance': 'Pedir un certificado de seguro',
  'type.askInsuranceHint':
    'Los visitantes suben una foto o PDF y su fecha de vencimiento. A quienes regresan no se les pide de nuevo mientras esté vigente.',
  'settings.title': 'Documentos vencidos o faltantes',
  'settings.warn': 'Dejarlos entrar y avisar al personal (recomendado)',
  'settings.block': 'Detener el registro hasta que tengan uno vigente',
  'settings.saved': 'Guardado.',
  'hosts.title': 'A quién pueden buscar los visitantes',
  'hosts.hint':
    'El visitante elige a una de estas personas al registrarse, y esa persona recibe un correo. Los visitantes solo ven los nombres.',
  'hosts.empty':
    'Nadie todavía. Los visitantes pueden escribir un nombre, y no se envía ningún correo.',
  'hosts.remove': 'Quitar a {name}',
  'hosts.name': 'Nombre de la persona',
  'hosts.email': 'Correo para avisos de llegada',
  'hosts.language': 'Idioma del correo',
  'hosts.add': 'Agregar persona',
  'rollCall.start': 'Pase de lista',
  'rollCall.title': 'Pase de lista de evacuación',
  'rollCall.intro':
    'Crea una lista de todas las personas registradas en este momento. Toque a cada persona cuando esté localizada. Otras personas del personal pueden abrir esta pantalla y marcar también.',
  'rollCall.begin': 'Empezar el pase de lista',
  'rollCall.count': '{n} de {total} localizadas',
  'rollCall.nobody': 'No había nadie registrado cuando empezó este pase de lista.',
  'rollCall.stillMissing': '{n} sin localizar',
  'rollCall.groupMissing': 'Sin localizar',
  'rollCall.groupAccounted': 'Localizadas',
  'rollCall.tapWhenFound': 'Toque al encontrar',
  'rollCall.here': 'Aquí',
  'rollCall.notAccounted': 'Sin localizar al terminar',
  'rollCall.print': 'Imprimir esta lista',
  'rollCall.newCall': 'Empezar un nuevo pase de lista',
  'rollCall.offline':
    'Sin conexión. Sus marcas se guardan en este teléfono y se enviarán cuando vuelva la conexión.',
  'rollCall.finish': 'Terminar el pase de lista',
  'rollCall.confirmFinish': '{n} sin localizar. ¿Terminar de todos modos?',
  'rollCall.finished': 'Terminado a las {time}: {n} de {total} localizadas.',
  'rollCall.history': 'Pases de lista anteriores',
  'rollCall.historyItem': '{date} · {n} de {total} · iniciado por {name}',
  'rollCall.back': 'Volver a quién está en el sitio',
  // Roll call with no signal (decision 0071).
  // es: needs a native read
  // es: needs a native read
  'onSite.notSent': 'Aún no enviado',
  // es: needs a native read
  'visit.videoOffline': 'Video de seguridad no visto (sin conexión)',
  // es: needs a native read
  // A kept sign-in refused for good (decision 0124): never sent, and why, in plain words.
  // es: needs a native read
  'onSite.refused': 'No enviado: {reason}',
  // es: needs a native read
  'onSite.refusedNote': 'Se registró en esta tableta sin señal a las {time}. No se enviará.',
  // es: needs a native read
  'onSite.refused.reason.form': 'no coincidía con el formulario del sitio',
  // es: needs a native read
  'onSite.refused.reason.tooLarge': 'su archivo es demasiado grande para enviarlo',
  // es: needs a native read
  'onSite.refused.reason.other': 'el sitio no lo aceptó',
  'onSite.notSentNote':
    'Se registró en esta tableta sin señal a las {time}. Se envía cuando vuelva la señal.',
  // es: needs a native read
  'rollCall.notSent':
    'Aún no están en esta lista: se registraron en esta tableta sin señal. Búsquelos también: {names}.',
  'onSite.saved':
    'Sin señal. Esta es la lista guardada en este teléfono a las {time}: {n} en el sitio entonces.',
  // es: needs a native read
  'rollCall.fromSaved':
    'Sin señal. Este pase de lista usa la lista guardada en este teléfono a las {time}. Puede faltar quien se haya registrado en otro teléfono desde entonces. Sus marcas se guardan en este teléfono y se envían cuando vuelva la señal.',
  // es: needs a native read
  'rollCall.savedReady':
    'Sin señal. Empezar el pase de lista usará la lista guardada en este teléfono a las {time}.',
  // es: needs a native read
  'rollCall.noSaved':
    'Sin señal y todavía no hay una lista guardada en este teléfono. Abra En el sitio ahora cuando tenga señal, o empiece el pase de lista cuando vuelva la señal.',
  // es: needs a native read
  'rollCall.joined':
    'Otra persona del personal empezó este pase de lista antes. Este teléfono ya está en el suyo y sus marcas se conservaron.',
  // es: needs a native read
  'rollCall.notKept':
    'No se pudo guardar este pase de lista: se empezó hace demasiado tiempo o el reloj de este teléfono no está bien. Empiece uno nuevo.',
  // es: needs a native read
  'rollCall.signedOut':
    'Su sesión terminó, así que este pase de lista aún no se ha enviado. Sus marcas se guardan en este teléfono: vuelva a entrar en este teléfono y abra Pase de lista para enviarlas.',
  // es: needs a native read
  'rollCall.signInAgain': 'Volver a entrar',
  'team.title': 'Su equipo',
  'team.hint':
    'Personas que pueden entrar para ver quién está en el sitio, el registro de visitas y el pase de lista. Cada una recibe un enlace por correo; sin contraseñas.',
  'team.you': 'usted',
  'team.invited': 'invitada, todavía no ha entrado',
  'team.role.owner': 'Propietario',
  'team.role.admin': 'Administrador',
  'team.role.staff': 'Personal',
  'team.roleHint.owner': 'todo, incluida la facturación y administrar propietarios',
  'team.roleHint.admin': 'todo menos la facturación y administrar propietarios',
  'team.roleHint.staff': 'quién está, registro de visitas, pase de lista',
  'team.roleOf': 'Rol de {name}',
  'team.remove': 'Quitar a {name}',
  'team.name': 'Su nombre',
  'team.email': 'Su correo de trabajo',
  'team.newRole': 'Rol',
  'team.invite': 'Enviar invitación',
  'team.sent': 'Invitación enviada a {email}. El enlace funciona durante 7 días.',
  'visit.screeningPassed': 'Pasó las preguntas de salud',
  'retention.title': 'Cuánto tiempo se guardan los registros',
  'retention.hint':
    'Los registros de visitas y los acuerdos firmados más antiguos se eliminan automáticamente cada noche. Descargue antes lo que necesite guardar por más tiempo.',
  'retention.year': '{n} año',
  'retention.years': '{n} años',
  'retention.default': '(predeterminado)',
  'previous.title': 'Registros de su sistema anterior',
  'previous.hint':
    'Guarde los registros de visitantes del sistema que usaba antes de Entrisa, en archivos CSV o PDF de hasta 25 MB. Se guardan por el mismo tiempo que sus registros y aparecen en el paquete para auditoría. Entrisa no los capturó y no puede comprobar su contenido.',
  'previous.dates': 'Fechas que cubren estos registros (opcional)',
  'previous.from': 'Primer día',
  'previous.to': 'Último día',
  'previous.datesInvalid':
    'Indique los dos días, con el primero igual o anterior al último, o deje ambos vacíos.',
  // es: needs a native read
  'previous.choose': 'Subir archivos CSV o PDF',
  'previous.uploading': 'Subiendo…',
  'previous.uploaded': 'Se subió {name}.',
  'previous.empty': 'Todavía no hay archivos de un sistema anterior.',
  'previous.covers': 'Cubre del {from} al {to}',
  'previous.noDates': 'No se indicaron las fechas',
  'previous.by': 'Subido el {date} por {name} · {size}',
  'previous.download': 'Descargar {name}',
  'previous.delete': 'Eliminar',
  'previous.deleteLabel': 'Eliminar {name}',
  'previous.confirm': '¿Eliminar {name}? No se puede deshacer.',
  'previous.confirmYes': 'Eliminar archivo',
  'previous.keep': 'Conservar',
  'previous.deleted': 'Se eliminó {name}.',
  'setup.nav.previous': 'Sistema anterior',
  // es: needs a native read
  'setup.nav.paper': 'Hojas en papel',
  'visit.notFound': 'Esta visita no es de este sitio.',
  'staff.notFound': 'Página no encontrada',
  'staff.notFound.back': 'Ir a En el sitio',
  'visit.back': 'Volver al registro',
  'visit.answers': 'Respuestas',
  'visit.covered': 'Cubiertos por una firma anterior',
  'visit.coveredBy': 'Cubierto por la firma del {date}',
  'visit.signatures': 'Acuerdos firmados',
  'visit.revision': 'Revisión {n}',
  'visit.signedIn': 'Entrada',
  'visit.signedOut': 'Salida',
  'visit.status': 'Estado',
  'visit.host': 'Visita a',
  'visit.contact': 'Contacto',
  'visit.typedOnly': 'Firmado solo con el nombre escrito',
  'visit.wordingHash': 'Huella del texto exacto firmado',
  'visit.noAnswer': 'Sin respuesta',
  'visit.language.en': 'Inglés',
  'visit.language.es': 'Español',
  'status.onSite': 'En el sitio',
  'status.self': 'Salida registrada por el visitante',
  'status.host': 'Salida registrada por {name}',
  'status.hostUnknown': 'Salida registrada por el personal',
  'status.replaced': 'Se registró de nuevo antes de salir',
  'status.auto': 'Cerrado automáticamente: no se registró la hora real de salida',
  'qr.title': 'Su código QR',
  'qr.body':
    'Los visitantes escanean este código, o abren el enlace, para registrarse. Imprima el cartel para ponerlo en su entrada.',
  'qr.live': 'Activo: los visitantes ya pueden registrarse',
  'qr.notLive': 'Todavía no está activo: los visitantes no pueden registrarse.',
  'qr.askOwner': 'Todavía no está activo. Pida al propietario de su sitio que empiece la prueba.',
  'qr.none': 'Su código QR no se cargó. Recargue la página o escriba a {email}.',
  'qr.imageLabel': 'Código QR de {place}',
  'tablet.title': 'Tableta en la entrada',
  'tablet.body':
    'Abra este enlace en una tableta y déjela en la pantalla de bienvenida. Se reinicia después de cada visitante.',
  'tablet.link': 'Enlace de la tableta',
  'tablet.create': 'Crear enlace de tableta',
  'tablet.askOwner': 'Un propietario o administrador puede crear el enlace de la tableta.',
  'qr.copy': 'Copiar enlace',
  'qr.copied': 'Copiado',
  'qr.open': 'Abrir la página de registro',
  'qr.unavailable':
    'Este código QR se creó antes de que se guardaran los enlaces. Sigue funcionando; para reimprimirlo se necesita un código nuevo.',
  'nav.setup': 'Configuración',
  'setup.title': 'Configuración',
  'setup.look': 'El aspecto de su sitio',
  'setup.sections': 'Secciones de la configuración',
  'setup.nav.look': 'Aspecto',
  'setup.nav.hosts': 'Anfitriones',
  'setup.nav.records': 'Registros',
  'setup.nav.procedure': 'Procedimiento',
  'setup.procedureHint':
    'Opcional. Texto listo sobre la entrada de visitantes y contratistas que puede copiar a sus propios SOP, completado con su configuración.',
  'setup.procedureOpen': 'Abrir el texto del procedimiento',
  'procedure.title': 'Procedimiento de entrada de visitantes y contratistas',
  'procedure.intro':
    'Opcional. Texto para adaptar a sus propios SOP, completado con su configuración. El texto resaltado entre [corchetes] lo completa usted. Por ahora el texto está solo en inglés.',
  'procedure.copy': 'Copiar texto',
  'procedure.copied': 'Copiado',
  'procedure.copyFailed':
    'Su navegador no pudo copiar. Seleccione el texto y cópielo, o descargue el archivo de Word.',
  'procedure.docx': 'Descargar archivo de Word (.docx)',
  'procedure.back': 'Volver a Configuración',
  'setup.types': 'Tipos de visitante',
  'setup.typesHint':
    'Lo que eligen los visitantes al escanear su código QR. Cada uno tiene sus propias preguntas y acuerdos.',
  'setup.addType': 'Agregar un tipo de visitante',
  'setup.newTypeName': 'Nombre del nuevo tipo de visitante',
  'setup.inactive': 'Oculto',
  'setup.countQuestion': '{n} pregunta',
  'setup.countQuestions': '{n} preguntas',
  'setup.countAgreement': '{n} acuerdo',
  'setup.countAgreements': '{n} acuerdos',
  'setup.unsaved': 'Cambios sin guardar',
  'setup.agreements': 'Acuerdos',
  'setup.agreementsHint':
    'Cambiar el texto publica una nueva revisión. Las firmas ya dadas conservan el texto exacto que se firmó.',
  'setup.addAgreement': 'Nuevo acuerdo',
  'setup.revisionCount': 'Revisión {n} · firmado {count} veces',
  'setup.retired': 'Retirado',
  'setup.edit': 'Editar',
  'setup.back': 'Volver a configuración',
  'setup.save': 'Guardar cambios',
  'setup.saved': 'Guardado',
  // es: needs a native read
  'setup.saving': 'Guardando…',
  // es: needs a native read
  'leaveWhileSaving.title': 'Todavía se está guardando',
  // es: needs a native read
  'leaveWhileSaving.body': 'Todavía se está guardando un cambio. Si sale ahora, puede perderse.',
  // es: needs a native read
  'leaveWhileSaving.stay': 'Permanecer en esta página',
  // es: needs a native read
  'leaveWhileSaving.leave': 'Salir de todos modos',
  'setup.noChanges': 'Sin cambios',
  'setup.saveFailed': 'No se guardó: {reason}',
  'setup.english': 'Inglés',
  'setup.spanish': 'Español (opcional)',
  'type.name': 'Nombre',
  'type.active': 'Mostrar este tipo de visitante en la pantalla de registro',
  'type.questions': 'Preguntas',
  'type.noQuestions': 'Sin preguntas. Los visitantes pasan directo a los acuerdos.',
  'type.addQuestion': 'Agregar una pregunta',
  'type.agreements': 'Acuerdos a firmar, en orden',
  'question.label': 'Pregunta',
  'question.kind': 'Tipo de respuesta',
  'question.kind.text': 'Texto corto',
  'question.kind.yes_no': 'Sí o no',
  'question.kind.choice': 'Elegir una opción',
  'question.required': 'La respuesta es obligatoria',
  'question.screening': 'Detener el registro con una respuesta (preguntas de salud)',
  'question.allowed': 'Respuesta que permite la entrada',
  'question.blockedMessage': 'Mensaje que se muestra al detener el registro',
  'question.options': 'Opciones',
  'question.option': 'Opción {n}',
  'question.addOption': 'Agregar una opción',
  'question.condition': 'Hacer esta pregunta',
  'question.always': 'Siempre',
  'question.onlyIf': 'Solo si “{question}” es “{answer}”',
  'question.moveUp': 'Subir',
  'question.moveDown': 'Bajar',
  'question.remove': 'Quitar',
  'agreement.titleLabel': 'Título',
  'agreement.wording': 'Texto',
  'agreement.reuse': 'Pedir a los visitantes que firmen',
  'agreement.reuse.every': 'En cada visita',
  'agreement.reuse.once':
    'Una vez (hasta que cambie el texto; se pide de nuevo después de {max} meses como máximo)',
  'agreement.reuse.months': 'Cada cierto número de meses',
  'agreement.reuse.monthsField': 'Meses entre firmas',
  'agreement.reuse.monthsInvalid': 'Escriba un número de meses de 1 a {max}.',
  'agreement.reuse.hint':
    'Solo en el propio teléfono del visitante, nunca en una tableta compartida. Editar el texto vuelve a pedir la firma a todos.',
  'agreement.save': 'Guardar',
  'agreement.requireSignature': 'Los visitantes deben firmarlo',
  'agreement.publish': 'Publicar como revisión {n}',
  'agreement.publishHint':
    'Los nuevos visitantes verán el nuevo texto. Las {count} firmas ya dadas conservan el texto que firmaron.',
  'agreement.create': 'Crear acuerdo',
  'agreement.retire': 'Retirar este acuerdo',
  'agreement.retireHint':
    'Un acuerdo retirado ya no se ofrece a nadie. Las firmas existentes se conservan.',
  'agreement.restore': 'Volver a ofrecer este acuerdo',
  'branding.title': 'Logotipo',
  'branding.hint':
    'Se muestra a los visitantes al escanear su código QR y se imprime en su cartel. PNG, JPEG o WebP, hasta 300 KB.',
  'branding.choose': 'Elegir un logotipo',
  'branding.remove': 'Quitar el logotipo',
  'branding.none': 'Aún no hay logotipo.',
  'branding.alt': 'Logotipo de {name}',
  'poster.print': 'Imprimir cartel',
  'poster.open': 'Cartel',
  'poster.headline': 'Regístrese aquí',
  'poster.headlineOther': 'Sign in here',
  'poster.step1': 'Abra la cámara de su teléfono y apunte al código.',
  'poster.step2':
    'Toque el enlace, elija quién es usted y regístrese. No necesita ninguna aplicación.',
  'poster.step3': 'Escanee de nuevo al irse, para registrar su salida.',
  'poster.otherLanguage':
    'Open your phone’s camera, point it at the code, and follow the steps. No app needed.',
  'poster.orVisit': 'O abra:',
  // De vuelta del pago de Stripe iniciado en "Su sitio está listo" (decisión 0073).
  // es: needs a native read
  'poster.trialStarted': 'Su prueba gratuita ha comenzado',
  // es: needs a native read
  'poster.trialNext': 'Imprima este cartel y colóquelo en la entrada.',
  'nav.billing': 'Facturación',
  'billing.title': 'Facturación',
  'billing.qrOff':
    'Su código QR aún no está activo: los visitantes no pueden registrarse hasta que empiece su prueba.',
  'billing.qrOffAction': 'Empezar la prueba gratuita',
  'billing.lapsed':
    'Su código QR está desactivado: los visitantes no pueden registrarse hasta que haya un plan activo.',
  'billing.lapsedAction': 'Elegir un plan',
  'billing.askOwner': 'Pida al propietario de su sitio que lo vuelva a activar.',
  'billing.ownerOnly': 'Solo el propietario puede cambiar la facturación.',
  'billing.trialHint':
    'Su código QR se activa en cuanto empieza su prueba gratuita de {days} días. Agregue un método de pago ahora: no se cobra nada hasta que termine la prueba, y puede cancelar antes en cualquier momento.',
  'billing.noTrialHint': 'Elija un plan para volver a activar su código QR.',
  'billing.monthly': '${price} por ubicación al mes',
  'billing.yearly': '${price} por ubicación al año',
  'billing.twoMonthsFree': 'dos meses gratis',
  'billing.startMonthly': 'Empezar prueba gratuita, ${price} al mes',
  'billing.startYearly': 'Empezar prueba gratuita, ${price} al año',
  'billing.cardOnStripe':
    'Ingresará su método de pago en la página de Stripe. No se cobra nada hasta que termine la prueba.',
  'billing.checkoutFailed': 'No pudimos abrir el pago. Inténtelo de nuevo o escríbanos a {email}.',
  'billing.portalFailed':
    'No pudimos abrir el portal de facturación. Inténtelo de nuevo o escríbanos a {email}.',
  'billing.subscribeMonthly': 'Suscribirse mensualmente',
  'billing.subscribeYearly': 'Suscribirse anualmente',
  'billing.included':
    'Todo está incluido: registro, acuerdos, documentos, alertas por correo, exportaciones. Solo las alertas por mensaje de texto y los gafetes físicos tienen costo adicional.',
  'billing.status.trialing': 'Prueba gratuita hasta el {date}',
  'billing.status.active': 'Activa',
  'billing.status.past_due':
    'El pago falló. Stripe lo está reintentando; actualice su método de pago para evitar una interrupción. El registro sigue funcionando mientras tanto.',
  'billing.status.canceled': 'Cancelada. El registro por QR está desactivado.',
  'billing.status.unpaid': 'Sin pagar. El registro por QR está desactivado.',
  'billing.status.incomplete': 'Esperando el primer pago.',
  'billing.status.incomplete_expired': 'El primer pago no se completó.',
  'billing.status.paused': 'En pausa. El registro por QR está desactivado.',
  'billing.plan.monthly': 'Plan mensual',
  'billing.plan.yearly': 'Plan anual',
  'billing.renews': 'Se renueva el {date}',
  'billing.endsNoCharge': 'Su plan termina el {date}. No se le cobrará.',
  'billing.firstCharge':
    'Se cobrarán ${price} a su método de pago el {date}, a menos que cancele antes.',
  // es: needs a native read
  'billing.discount.percent': '{percent}% de descuento',
  // es: needs a native read
  'billing.discount.amount': '${amount} de descuento',
  // es: needs a native read
  'billing.discount.until': '{off} hasta el {date}',
  // es: needs a native read
  'billing.discount.forever': '{off} mientras dure el plan',
  // es: needs a native read
  'billing.discount.once': '{off} en el próximo cobro',
  // es: needs a native read
  'billing.discount.named': '{name}: {discount}',
  // es: needs a native read
  'billing.firstChargeCovered':
    'No se cobra nada cuando termine su prueba gratuita el {date}: su descuento lo cubre.',
  // es: needs a native read
  'billing.firstChargeDiscounted':
    'Se cobrarán ${price} por ubicación, menos su descuento, a su método de pago el {date}, a menos que cancele antes.',
  'billing.manageHint':
    'Su método de pago, facturas y recibos los guarda Stripe, nuestro procesador de pagos; el botón de arriba los abre.',
  'billing.off': 'La facturación no está activada para este sitio.',
  'billing.deletesOn':
    'Su suscripción terminó. Descargue sus registros antes del {date}; después, los datos de este sitio se eliminan definitivamente.',
  'billing.downloadRecords': 'Descargar registros',
  'billing.manage': 'Administrar método de pago, facturas y plan',
  'billing.keep': 'Mantener mi plan',
  'billing.kept': 'Su plan está activo de nuevo. No perderá el acceso.',
  'billing.keepFailed': 'No pudimos mantener su plan. Inténtelo de nuevo o escríbanos a {email}.',
  'billing.active': 'Su plan está activo.',
  'billing.cancel': 'Cancelar el plan',
  'billing.cancelled': 'Su cancelación se registró. Puede tardar unos segundos en aparecer aquí.',
  'billing.checking': 'Consultando su plan con Stripe…',
  'billing.stillActive':
    'Su plan sigue activo. Si acaba de cancelar, puede tardar un minuto en aparecer aquí.',
  'cancel.title': 'Antes de cancelar',
  // es: needs a native read
  'cancel.legend': '¿Cuál es el motivo principal? (opcional)',
  'cancel.reason.too_expensive': 'Cuesta demasiado',
  'cancel.reason.not_using': 'No lo usamos lo suficiente',
  'cancel.reason.temporary': 'Solo lo necesitamos parte del año',
  'cancel.reason.missing_feature': 'Le falta algo que necesitamos',
  'cancel.reason.switching': 'Estamos cambiando a otra herramienta',
  'cancel.reason.other': 'Otro motivo',
  'cancel.noteMissing': 'Cuéntenos qué falta (opcional)',
  'cancel.noteSwitching': '¿Qué herramienta y qué le hizo cambiar? (opcional)',
  'cancel.noteOther': '¿Algo más que quiera agregar? (opcional)',
  'cancel.noteLeft': 'Quedan {n} caracteres',
  'cancel.continue': 'Continuar',
  // es: needs a native read
  'cancel.skip': 'Omitir y cancelar',
  // es: needs a native read
  'cancel.noCharge': 'No se cobra nada más después del {date}, cuando termina su período actual.',
  // es: needs a native read
  'cancel.noChargeNoDate': 'No se cobra nada más cuando termine su período actual.',
  // es: needs a native read
  'cancel.recordsUntil':
    'Puede descargar sus registros hasta el {date}, {days} días después de que termine su plan.',
  // es: needs a native read
  'cancel.recordsNoDate':
    'Puede descargar sus registros durante {days} días después de que termine su plan.',
  // es: needs a native read
  'cancel.download.title': 'Descargar todo ahora',
  // es: needs a native read
  'cancel.download.intro':
    'Todas las visitas y los acuerdos firmados que su sitio conserva, en un paquete de auditoría y una hoja de cálculo.',
  // es: needs a native read
  'cancel.download.years':
    'Su historial abarca más de un año, así que se descarga un paquete y una hoja de cálculo por año.',
  // es: needs a native read
  'cancel.download.range': 'Del {from} al {to}',
  // es: needs a native read
  'cancel.download.none': 'Todavía no hay registros para descargar.',
  // es: needs a native read
  'cancel.download.failed':
    'No pudimos mostrar sus registros. Vuelva a cargar la página o descárguelos desde el registro de visitas.',
  'cancel.keep': 'Conservar mi plan',
  // El reembolso completo de 60 días (decisión 0080). es: needs a native read
  'billing.refundLine':
    'Reembolso completo si lo pide a más tardar el {date} (60 días después de su primer cobro)', // es: needs a native read
  'billing.refundButton': 'Obtener un reembolso completo', // es: needs a native read
  'refund.question': '¿Reembolsar {amount} y terminar su plan ahora?', // es: needs a native read
  'refund.records': 'Podrá descargar sus registros hasta el {date}.', // es: needs a native read
  'refund.confirm': 'Reembolsar y terminar mi plan', // es: needs a native read
  'refund.done': 'Reembolsamos {amount}.', // es: needs a native read
  'refund.doneStatement': 'Suele aparecer en su estado de cuenta en 5 a 10 días hábiles.',
  'refund.doneRecords': 'Su plan terminó. Puede descargar sus registros hasta el {date}.', // es: needs a native read
  'refund.back': 'Volver a Facturación', // es: needs a native read
  'refund.failed':
    'El reembolso no terminó. No se cobra nada dos veces: inténtelo de nuevo en un momento o escriba a {email}.', // es: needs a native read
  'refund.closed':
    'Ya pasaron los 60 días para el reembolso completo. Escriba a {email} si tiene preguntas.', // es: needs a native read
  'cancel.next': 'Después confirmará en Stripe.',
  'billing.started':
    'Gracias: su prueba está empezando. Puede tardar unos segundos en aparecer aquí.',
  'start.title': 'Su sitio está listo',
  'start.intro': 'Unos pasos y los visitantes podrán registrarse.',
  'start.poster': 'Imprima su cartel con el código QR y colóquelo en la entrada.',
  'start.posterAction': 'Imprimir cartel',
  'start.trial': 'Empiece su prueba gratuita de {days} días.',
  'start.stepOf': 'Paso {n} de {total}',
  'start.done': 'hecho',
  'start.trialAction': 'Empezar prueba gratuita',
  'start.trialThen':
    'Después, ${price} por ubicación al mes. Ingresará su método de pago en la página de Stripe; no se cobra nada hasta que termine la prueba.',
  'start.trialYearly': '¿Prefiere el plan anual (${price}, dos meses gratis)?',
  'start.logo': 'Opcional: agregue su logotipo. Los visitantes lo verán al registrarse.',
  'start.procedure':
    'Opcional: texto listo para sus propios SOP sobre la entrada de visitantes y contratistas, completado con su configuración.',
  'start.procedureAction': 'Copiar el texto del procedimiento',
  'start.test':
    'Pruébelo: escanee el cartel con su teléfono y regístrese como visitante. Aparecerá en esta pantalla.',
  // Seguimiento de clientes potenciales (decisión 0023): el celular opcional al registrarse.
  'signup.phone': 'Número de celular',
  'signup.phoneHint': 'Si se atasca, Lowry le puede enviar un mensaje de texto.',
  'signup.phoneInvalid': 'Escriba un número de celular de EE. UU. o Canadá, o déjelo vacío.',
  // Marca del cliente: el color propio del sitio y su mensaje de bienvenida.
  'branding.color.title': 'Color de marca',
  'branding.color.hint':
    'Se usa en la barra superior y el botón principal de las pantallas de registro de visitantes, y como acento en su cartel.',
  'branding.color.unset': 'Sin color. Los visitantes ven el registro sin personalizar.',
  'branding.color.none': 'Ninguno',
  'branding.color.notSet': 'Sin color',
  'branding.color.choose': 'Elegir un color',
  'branding.color.label': 'Color',
  'branding.color.picker': 'Elegir un color',
  'branding.color.hex': 'Código hexadecimal',
  'branding.color.invalid': 'Escriba un color como #1A73E8.',
  'branding.color.pass': 'Contraste de {ratio}:1 con texto {text}. Cumple AA.',
  'branding.color.textWhite': 'blanco',
  'branding.color.textDark': 'oscuro',
  'branding.color.fail':
    'Este color es difícil de leer con texto blanco o con texto oscuro. Pruebe {suggested} o elija un tono más oscuro o más claro.',
  'branding.color.useSuggested': 'Usar {suggested}',
  'branding.color.save': 'Guardar color de marca',
  'branding.color.reset': 'Volver al color predeterminado de Entrisa',
  'branding.preview': 'Vista previa',
  'branding.welcome.title': 'Mensaje de bienvenida',
  'branding.welcome.hint':
    'Un mensaje corto que aparece debajo del nombre de su sitio en la primera pantalla de registro. Hasta 140 caracteres, solo texto.',
  'branding.welcome.legal':
    'Esto es solo un saludo. No reemplaza las declaraciones de seguridad y legales que firman los visitantes.',
  'branding.welcome.englishFirst': 'Escriba primero el mensaje de bienvenida en inglés.',
  'branding.welcome.plain': 'El mensaje de bienvenida es solo texto: sin enlaces ni HTML.',
  'branding.welcome.oneLine': 'Escriba el mensaje de bienvenida en una sola línea.',
  'branding.welcome.count': '{n}/140',
  'branding.welcome.save': 'Guardar mensaje de bienvenida',
  'branding.welcome.remove': 'Quitar mensaje de bienvenida',
  // "Visitor sign-in by Entrisa" under the visitor screens (decision 0055).
  'branding.link.label':
    'Mostrar ‘Registro de visitantes con Entrisa’ al final de sus pantallas de visitantes',
  'branding.link.hint':
    'Un pequeño enlace a Entrisa debajo del último botón. Nunca aparece en una tableta de quiosco.',
  // When the visitor page cannot load or send (decision 0072).
  // es: needs a native read
  'branding.fallback.title': 'Si la página de registro no carga',
  // es: needs a native read
  'branding.fallback.hint':
    'Los visitantes ven esto cuando la página de registro no carga o no se envía en 8 segundos. Déjelo vacío para usar: “Por favor escriba su nombre en la hoja de papel de la recepción. Nosotros lo agregaremos.”',
  // es: needs a native read
  'branding.fallback.sentence': 'Qué decir a los visitantes',
  'branding.fallback.count': '{n}/200',
  // es: needs a native read
  'branding.fallback.englishFirst': 'Escriba primero la frase en inglés.',
  // es: needs a native read
  'branding.fallback.plain': 'La frase es texto simple: sin enlaces ni HTML.',
  // es: needs a native read
  'branding.fallback.oneLine': 'Escriba la frase en una sola línea.',
  // es: needs a native read
  'branding.fallback.phone': 'Teléfono al que pueden llamar los visitantes',
  // es: needs a native read
  'branding.fallback.phoneHint':
    'Se muestra como un botón Llamar. Déjelo vacío para no mostrar el botón.',
  // es: needs a native read
  'branding.fallback.phoneInvalid': 'Escriba un número de teléfono, como 555-555-0100.',
  // es: needs a native read
  'branding.fallback.save': 'Guardar frase y teléfono',
  // es: needs a native read
  'branding.fallback.print': 'Imprimir hoja de papel',
  // es: needs a native read
  'branding.fallback.printHint':
    'Una hoja de registro de una página con el nombre de su sitio, para la recepción.',
  // Appointment scheduling (decision 0047).
  'nav.schedule': 'Horario',
  'schedule.title': 'Horario',
  'schedule.today': 'Hoy',
  'schedule.prev': 'Día anterior',
  'schedule.next': 'Día siguiente',
  'schedule.emptyToday': 'No hay reservas hoy.',
  'schedule.emptyDay': 'No hay reservas este día.',
  'schedule.share': 'Comparta su enlace de reservas',
  'schedule.kind.delivery': 'Entrega',
  'schedule.kind.pickup': 'Recogida',
  'schedule.kind.visit': 'Visita',
  'schedule.status.booked': 'Reservado',
  'schedule.status.requested': 'Solicitado',
  'schedule.status.arrived': 'Llegó',
  'schedule.status.no_show': 'No se presentó',
  'schedule.status.canceled': 'Cancelado',
  'schedule.door': 'Puerta',
  'schedule.doorFor': 'Puerta para {company}',
  'schedule.noDoor': '—',
  'schedule.doorIs': 'Puerta {door}',
  'schedule.pending': 'Faltan los datos del conductor',
  'schedule.driver': 'Conductor {name}',
  'schedule.trailer': 'Remolque {trailer}',
  'schedule.reference': 'Ref. {reference}',
  'schedule.code': 'Código {code}',
  'schedule.bol': 'Conocimiento de embarque',
  'schedule.arrived': 'Llegó',
  'schedule.noShow': 'No se presentó',
  'schedule.cancel': 'Cancelar',
  'schedule.cancelConfirm': '¿Cancelar la reserva de {company}? Les enviamos un correo.',
  'schedule.cancelYes': 'Sí, cancelar',
  'schedule.keep': 'Mantener',
  'schedule.approve': 'Aprobar',
  'schedule.decline': 'Rechazar',
  'schedule.openVisit': 'Abrir la visita',
  'schedule.failed': 'No se guardó. Inténtelo de nuevo.',
  'onSite.booked': 'Reservado {time}',
  'scheduling.title': 'Reservas',
  'scheduling.intro':
    'Transportistas y visitantes reservan una hora en su propia página de reservas. Nada más cambia al registrarse.',
  'scheduling.enabled': 'Aceptar reservas',
  'scheduling.hours': 'Horario de atención',
  'scheduling.closed': 'Cerrado',
  'scheduling.opens': 'Abre',
  'scheduling.closes': 'Cierra',
  'scheduling.dayOpens': '{day} abre',
  'scheduling.dayCloses': '{day} cierra',
  'scheduling.doors': 'Andenes: cuántos camiones a la vez',
  'scheduling.length': '{kind}: cuánto dura',
  'scheduling.dontOffer': 'No ofrecer',
  'scheduling.minutes': '{n} minutos',
  'scheduling.notice': 'Aviso mínimo',
  'scheduling.noticeNone': 'Ninguno',
  'scheduling.hoursN': '{n} horas',
  'scheduling.approval': 'Aprobar cada reserva antes de confirmarla',
  'scheduling.address': 'Dirección',
  'scheduling.instructions': 'Indicaciones para conductores',
  'scheduling.instructionsEs': 'Indicaciones en español',
  'scheduling.save': 'Guardar',
  'scheduling.link': 'Su enlace de reservas',
  'scheduling.copy': 'Copiar enlace',
  'scheduling.copied': 'Copiado',
  'scheduling.print': 'Imprimir código QR',
  'scheduling.newLink': 'Crear un enlace nuevo',
  'scheduling.newLinkConfirm':
    'El enlace anterior y su código QR dejarán de funcionar. ¿Crear uno nuevo?',
  'scheduling.newLinkYes': 'Sí, crear un enlace nuevo',
  'scheduling.failed': 'No se guardó. Revise el horario e inténtelo de nuevo.',
  'schedulePoster.title': 'Programe una entrega o visita',
  'schedulePoster.scan': 'Escanee para reservar una hora',
  'schedulePoster.print': 'Imprimir',
  // Vista previa del registro de visitantes para el personal (decisión 0057).
  'preview.link': 'Ver lo que ven los visitantes',
  'preview.intro': 'Recorra su registro como lo hará un visitante. No se guarda nada.',
  'preview.banner': 'Vista previa: no se guarda nada',
  'preview.exit': 'Cerrar vista previa',
  'preview.document':
    'Aquí los visitantes agregan este archivo. La vista previa no acepta archivos, así que continúa sin él.',
  'preview.passMark': 'Vista previa',
  'preview.passEnd':
    'Este es el pase que reciben sus visitantes. No se guardó nada: ni visita, ni firma, ni correo.',
  'preview.again': 'Empezar la vista previa de nuevo',
  // La solicitud de una reseña en G2 al propietario (decisión 0064).
  'reviewAsk.text':
    '¿Le está funcionando Entrisa? Una breve reseña en G2 ayuda a otras plantas a encontrarnos.',
  'reviewAsk.leave': 'Dejar una reseña',
  'reviewAsk.newTab': '(se abre en una pestaña nueva)',
  'reviewAsk.notNow': 'Ahora no',
  // La petición de un testimonio al propietario (decisión 0103).
  // es: needs a native read
  'testimonial.question': '¿Cómo le funciona Entrisa en su planta?',
  // es: needs a native read
  'testimonial.good': 'Funciona bien',
  // es: needs a native read
  'testimonial.okay': 'Más o menos',
  // es: needs a native read
  'testimonial.poor': 'No funciona bien',
  // es: needs a native read
  'testimonial.notNow': 'Ahora no',
  // es: needs a native read
  'testimonial.goodTitle': '¡Qué bueno! ¿Nos daría una frase que podamos citar?',
  // es: needs a native read
  'testimonial.goodHint':
    'Todos los campos son opcionales. No se publica nada si no marca la casilla, y en ese caso lo publicamos a mano.',
  // es: needs a native read
  'testimonial.quote': 'En una frase, ¿qué ha cambiado Entrisa para usted?',
  // es: needs a native read
  'testimonial.name': 'Su nombre',
  // es: needs a native read
  'testimonial.title': 'Su cargo',
  // es: needs a native read
  'testimonial.company': 'Empresa',
  // es: needs a native read
  'testimonial.optional': '(opcional)',
  // es: needs a native read
  'testimonial.publish': 'Se puede publicar en entrisa.com',
  // es: needs a native read
  'testimonial.send': 'Enviar',
  // es: needs a native read
  'testimonial.sending': 'Enviando…',
  // es: needs a native read
  'testimonial.badTitle': '¿Qué podríamos mejorar?',
  // es: needs a native read
  'testimonial.badHint': 'Esto le llega al equipo de Entrisa y nunca se publica.',
  // es: needs a native read
  'testimonial.thanks': 'Gracias. Su mensaje le llegó al equipo de Entrisa.',
  // es: needs a native read
  'testimonial.close': 'Cerrar',
  // es: needs a native read
  'testimonial.failed': 'No se envió. Revise su conexión e intente de nuevo.',
  // «Cuénteselo a otro gerente de planta» con el sitio ya listo (decisión 0100).
  // es: needs a native read
  'tellAPlant.title': 'Cuénteselo a otro gerente de planta',
  // es: needs a native read
  'tellAPlant.text':
    '¿Conoce una planta que todavía registra a sus visitantes en papel? Envíele su enlace. Si se convierte en cliente de pago, ambos reciben un mes gratis por una ubicación.',
  // es: needs a native read
  'tellAPlant.email': 'Correo',
  // es: needs a native read
  'tellAPlant.linkedin': 'Compartir en LinkedIn',
  // es: needs a native read
  'tellAPlant.newTab': '(se abre en una pestaña nueva)',
  // es: needs a native read
  'tellAPlant.copy': 'Copiar enlace',
  // es: needs a native read
  'tellAPlant.copied': 'Enlace copiado',
  // es: needs a native read
  'tellAPlant.copyFailed': 'No se pudo copiar. Su enlace: {link}',
  // es: needs a native read
  'tellAPlant.notNow': 'Ahora no',
  // es: needs a native read
  'tellAPlant.emailSubject': 'El registro de visitantes que usamos',
  // es: needs a native read
  'tellAPlant.emailBody':
    'Usamos Entrisa para el registro de visitantes y contratistas. Si quiere probarlo, aquí está mi enlace: {link}',
  // Paquetes después de elegir en el registro (decisión 0078).
  // es: needs a native read
  'signup.packPreview': 'Ver lo que verán los visitantes',
  // es: needs a native read
  'signup.packPreviewNewTab': '(se abre en una pestaña nueva)',
  // es: needs a native read
  'packPreview.banner': 'Vista previa: {pack}. No se guarda nada.',
  // es: needs a native read
  'packPreview.exit': 'Volver al registro',
  // es: needs a native read
  'packPreview.passEnd':
    'Este es el pase que reciben sus visitantes. No se guardó nada. Después de registrarse puede cambiar cualquier pregunta o acuerdo.',
  // es: needs a native read
  'packUpdate.title': 'Hay una actualización del paquete',
  // es: needs a native read
  'packUpdate.summary':
    'El paquete {pack} cambió desde que su sitio empezó con él (versión {from}, ahora {to}). Nada cambia en su sitio hasta que la aplique.',
  // es: needs a native read
  'packUpdate.see': 'Ver qué cambió',
  // es: needs a native read
  'packUpdate.pageTitle': 'Actualización del paquete',
  // es: needs a native read
  'packUpdate.intro':
    'Al aplicarla se hacen los cambios de "Cambiará". El texto nuevo se publica como una nueva versión del acuerdo, así que las firmas anteriores conservan el texto que se firmó.',
  // es: needs a native read
  'packUpdate.willChange': 'Cambiará',
  // es: needs a native read
  'packUpdate.staysYours': 'Queda como está en su sitio',
  // es: needs a native read
  'packUpdate.apply': 'Aplicar actualización',
  // es: needs a native read
  'packUpdate.applied':
    'Actualización aplicada: {applied} hechos, {kept} se quedaron como estaban.',
  // es: needs a native read
  'packUpdate.current': 'Su sitio está al día con el paquete {pack} (versión {version}).',
  // es: needs a native read
  'packUpdate.unknown':
    'Su sitio se configuró antes de que Entrisa guardara la versión del paquete con la que empezó, así que no se pueden comparar las actualizaciones. Puede cambiar cualquier cosa en Configuración.',
  // es: needs a native read
  'packUpdate.changed':
    'La actualización cambió mientras esta página estaba abierta. Esta es la actual.',
  // es: needs a native read
  'packUpdate.kind.type_added': 'Nuevo tipo de visitante: {subject}',
  // es: needs a native read
  'packUpdate.kind.type_renamed': 'Tipo de visitante con nombre nuevo: {subject}',
  // es: needs a native read
  'packUpdate.kind.type_documents': '{subject}: documentos que se piden',
  // es: needs a native read
  'packUpdate.kind.type_agreement_added': '{type}: también firma {subject}',
  // es: needs a native read
  'packUpdate.kind.question_added': '{type}: pregunta nueva "{subject}"',
  // es: needs a native read
  'packUpdate.kind.question_changed': '{type}: pregunta cambiada "{subject}"',
  // es: needs a native read
  'packUpdate.kind.agreement_added': 'Acuerdo nuevo: {subject}',
  // es: needs a native read
  'packUpdate.kind.agreement_reworded': 'Texto nuevo: {subject}',
  // es: needs a native read
  'packUpdate.kind.agreement_settings': '{subject}: cuándo los visitantes lo firman de nuevo',
  // es: needs a native read
  'packUpdate.kind.type_removed': 'Ya no está en el paquete: tipo de visitante {subject}',
  // es: needs a native read
  'packUpdate.kind.question_removed': '{type}: ya no está en el paquete: "{subject}"',
  // es: needs a native read
  'packUpdate.kind.agreement_removed': 'Ya no está en el paquete: {subject}',
  // es: needs a native read
  'packUpdate.outcome.yours': 'Usted cambió esto, así que se conserva su versión.',
  // es: needs a native read
  'packUpdate.outcome.exists': 'Su sitio ya tiene uno con este nombre.',
  // es: needs a native read
  'packUpdate.outcome.retired': 'Usted retiró este acuerdo.',
  // es: needs a native read
  'packUpdate.outcome.kept': 'Se conserva en su sitio: una actualización nunca quita nada.',
  // es: needs a native read
  'packUpdate.outcome.cannot': 'Depende de algo que su sitio ya no tiene.',
  // es: needs a native read
  'type.duplicate': 'Hacer una copia',
  // es: needs a native read
  'type.duplicateUnsaved': 'Guarde sus cambios primero y luego haga una copia.',
  // es: needs a native read
  'type.copyNotice':
    'Esto es una copia. Los visitantes no la ven hasta que marque "Mostrar este tipo de visitante en la pantalla de registro" y guarde.',
  // es: needs a native read
  'fieldLabels.title': 'Nombres de los campos en la pantalla de datos del visitante',
  // es: needs a native read
  'fieldLabels.hint':
    'Cambie el nombre de un campo para que se ajuste a su sitio, como "Transportista" para conductores. Deje un campo vacío para conservar su nombre habitual.',
  // es: needs a native read
  'fieldLabels.company': 'En lugar de "{default}"',
  // es: needs a native read
  'fieldLabels.host': 'En lugar de "{default}"',
  // es: needs a native read
  'fieldLabels.saved': 'Guardado. Los visitantes ven los nombres nuevos desde su próximo registro.',
  // Configuración, Integraciones: el webhook firmado de las entradas (decisión 0077).
  // es: needs a native read
  'setup.nav.integrations': 'Integraciones',
  // es: needs a native read
  'integrations.title': 'Integraciones',
  // es: needs a native read
  'integrations.webhookTitle': 'Webhook firmado',
  'integrations.hint':
    'Envíe cada entrada y salida a otro sistema que use, en el momento, como un webhook firmado.',
  // es: needs a native read
  'integrations.address': 'Dirección del webhook',
  // es: needs a native read
  'integrations.addressHint':
    'Empieza con https://. Le enviamos visit.signed_in y visit.signed_out.',
  // es: needs a native read
  'integrations.save': 'Guardar y crear un secreto',
  // es: needs a native read
  'integrations.saveNew': 'Guardar y crear un secreto nuevo',
  // es: needs a native read
  'integrations.newSecretNote':
    'Guardar de nuevo crea un secreto nuevo. El anterior deja de funcionar, y lo que esté pendiente no se envía.',
  // es: needs a native read
  'integrations.since': 'Enviando desde el {date}',
  // es: needs a native read
  'integrations.remove': 'Dejar de enviar',
  // es: needs a native read
  'integrations.removed': 'Detenido. No se envía nada más.',
  // es: needs a native read
  'integrations.secretTitle': 'Su secreto de firma',
  // es: needs a native read
  'integrations.secretOnce':
    'Cópielo ahora y guárdelo con el sistema que recibe el webhook. No lo volveremos a mostrar.',
  // es: needs a native read
  'integrations.copy': 'Copiar el secreto',
  // es: needs a native read
  'integrations.copied': 'Copiado',
  // es: needs a native read
  'integrations.done': 'Ya lo copié',
  // es: needs a native read
  'integrations.refused.not_an_address':
    'Eso no es una dirección web. Revísela e inténtelo de nuevo.',
  // es: needs a native read
  'integrations.refused.not_https': 'La dirección debe empezar con https://.',
  // es: needs a native read
  'integrations.refused.has_credentials':
    'Quite el nombre de usuario y la contraseña de la dirección.',
  // es: needs a native read
  'integrations.refused.private_address':
    'Esa dirección está en una red privada. Use una de internet pública.',
  // es: needs a native read
  'integrations.refused.unknown_host':
    'No encontramos esa dirección. Revísela e inténtelo de nuevo.',
  // es: needs a native read
  'integrations.verifyTitle': 'Cómo comprobar que cada envío es nuestro',
  // es: needs a native read
  'integrations.verify1':
    'Cada envío es un POST con un cuerpo JSON y un encabezado Entrisa-Signature: t=<hora>,v1=<firma>.',
  // es: needs a native read
  'integrations.verify2':
    'Calcule HMAC-SHA256 de la hora, un punto y el cuerpo tal como llegó, con el secreto completo como clave. Compárelo con v1 con una comparación de tiempo constante.',
  // es: needs a native read
  'integrations.verify3':
    'Rechácelo si la hora está a más de 5 minutos de su reloj. Entrisa-Delivery es igual en cada reintento, así puede omitir uno que ya tiene.',
  // es: needs a native read
  'integrations.fields':
    'El cuerpo trae: event, visit_id, site, time, visitor_name, company, visitor_type, host, certificate_status, y sign_out_method en las salidas. Nunca las respuestas a las preguntas de salud ni las firmas.',
  // es: needs a native read
  'integrations.deliveries': 'Últimos 20 envíos',
  // es: needs a native read
  'integrations.none': 'Todavía no se ha enviado nada.',
  // es: needs a native read
  'integrations.refresh': 'Actualizar',
  // es: needs a native read
  'integrations.event.visit.signed_in': 'Entrada',
  // es: needs a native read
  'integrations.event.visit.signed_out': 'Salida',
  // es: needs a native read
  'integrations.status.pending': 'Por enviar',
  // es: needs a native read
  'integrations.status.retrying': 'Reintentando',
  // es: needs a native read
  'integrations.status.delivered': 'Entregado',
  // es: needs a native read
  'integrations.status.failed': 'Falló',
  // es: needs a native read
  'integrations.status.not_sent': 'No enviado',
  // es: needs a native read
  'integrations.code': 'Respuesta {code}',
  // es: needs a native read
  'integrations.problem.timeout': 'Sin respuesta a tiempo',
  // es: needs a native read
  'integrations.problem.connection': 'No se pudo conectar',
  // es: needs a native read
  'integrations.problem.address_refused': 'Dirección rechazada',
  // es: needs a native read
  'integrations.tries': '{n} intentos',
  // Host alerts in chat (decision 0113).
  'chat.title': 'Avisos al anfitrión en el chat',
  'chat.hint':
    'Cada correo de aviso al anfitrión también puede ir a un canal de Slack, Microsoft Teams o Google Chat que su equipo revise. El correo se sigue enviando como siempre. Nunca se envían las respuestas de la evaluación ni por qué se detuvo a alguien.',
  'chat.service.slack': 'Slack',
  'chat.service.teams': 'Microsoft Teams',
  'chat.service.google_chat': 'Google Chat',
  'chat.notConnected': 'No conectado.',
  'chat.connectedSlack': 'Conectado a {channel} en {workspace}',
  'chat.connectedTo': 'Conectado a {place}',
  'chat.needsReconnect':
    'Este canal ya no existe o el enlace dejó de funcionar, así que no se están enviando avisos ahí. Vuelva a conectarlo.',
  'chat.connectSlack': 'Conectar Slack',
  'chat.connect': 'Conectar',
  'chat.connected': 'Conectado. Envíe un mensaje de prueba para comprobarlo.',
  'chat.test': 'Enviar un mensaje de prueba',
  'chat.testQueued': 'Mensaje de prueba enviado. Aparece en la lista de abajo en unos segundos.',
  'chat.disconnect': 'Desconectar',
  'chat.disconnected': 'Desconectado. Ya no se envía nada ahí.',
  'chat.address.teams': 'Dirección de Workflows de Teams',
  'chat.address.google_chat': 'Dirección de Google Chat',
  'chat.addressHint.teams':
    'En Teams, abra el canal, elija Workflows y luego "Post to a channel when a webhook request is received". Copie la dirección que le da y péguela aquí.',
  'chat.addressHint.google_chat':
    'En Google Chat, abra el espacio, luego Apps e integraciones y luego Webhooks. Agregue uno, copie su dirección y péguela aquí.',
  'chat.refused.wrong_host.teams':
    'Esa no es una dirección de Workflows de Teams. En Teams, use Workflows: "Post to a channel when a webhook request is received", y copie la dirección que le da.',
  'chat.refused.wrong_host.google_chat':
    'Esa no es una dirección de webhook de Google Chat. En el espacio, abra Apps e integraciones, luego Webhooks, y copie la dirección ahí.',
  'chat.refused.retired_teams_connector':
    'Microsoft retiró ese tipo de dirección de Teams. Haga una nueva en Teams con Workflows: "Post to a channel when a webhook request is received".',
  'chat.return.slack_connected':
    'Slack está conectado. Envíe un mensaje de prueba para comprobarlo.',
  'chat.return.slack_cancelled': 'Slack no se conectó. No cambió nada.',
  'chat.return.slack_failed': 'No se pudo conectar Slack. No cambió nada. Inténtelo de nuevo.',
  'chat.deliveries': 'Últimos 20 mensajes de chat',
  'chat.kind.arrived': 'Llegó un visitante',
  'chat.kind.stopped': 'Visitante detenido al registrarse',
  'chat.kind.test': 'Mensaje de prueba',
  'chat.problem.gone': 'El canal ya no existe',
  // Setup help (decision 0074).
  // es: needs a native read
  'list.open': 'Agregar una lista',
  // es: needs a native read
  'list.hint':
    'Pegue filas de una hoja de cálculo o elija un archivo CSV. Columnas: nombre, correo, idioma (en o es). Hasta {max} a la vez.',
  // es: needs a native read
  'list.paste': 'Pegue la lista',
  // es: needs a native read
  'list.file': 'Elegir un archivo CSV',
  // es: needs a native read
  'list.checking': 'Revisando la lista…',
  // es: needs a native read
  'list.caption': 'Lo que se agregará',
  // es: needs a native read
  'list.row': 'Fila',
  // es: needs a native read
  'list.person': 'Persona',
  // es: needs a native read
  'list.status': 'Estado',
  // es: needs a native read
  'list.ok': 'Lista',
  // es: needs a native read
  'list.problem.name_missing': 'Sin nombre',
  // es: needs a native read
  'list.problem.name_too_long': 'El nombre tiene más de 120 caracteres',
  // es: needs a native read
  'list.problem.name_has_link': 'El nombre tiene una dirección web',
  // es: needs a native read
  'list.problem.email_invalid': 'El correo no es válido',
  // es: needs a native read
  'list.problem.language_invalid': 'El idioma debe ser en o es',
  // es: needs a native read
  'list.problem.duplicate_in_list': 'Mismo correo que una fila anterior',
  // es: needs a native read
  'list.problem.already_added': 'Ya está agregada',
  // es: needs a native read
  'list.summary': '{good} listas para agregar, {bad} con un problema (no se agregan)',
  // es: needs a native read
  'list.tooMany': 'Esta lista tiene {n} filas. Agregue hasta {max} a la vez.',
  // es: needs a native read
  'list.add': 'Agregar {n} de esta lista',
  // es: needs a native read
  'list.added': 'Se agregaron {n} de la lista.',
  // es: needs a native read
  'list.teamNote':
    'Cada persona recibe una invitación como Personal y un correo. Puede cambiar los roles después.',
  // es: needs a native read
  'list.close': 'Cerrar',
  // es: needs a native read
  'helper.title': 'Ayuda de Entrisa',
  // es: needs a native read
  'helper.hint':
    'Entrisa puede configurar su sitio por usted. Entra como administrador y su acceso termina solo después de {days} días. Puede quitarlo antes.',
  // es: needs a native read
  'helper.invite': 'Invitar a Entrisa como ayudante',
  // es: needs a native read
  'helper.until': 'Ayudante de Entrisa · su acceso termina el {date}',
  // es: needs a native read
  'helper.sent': 'Se invitó a Entrisa. Su acceso termina el {date}.',
  // es: needs a native read
  'setupHelp.title': '¿Quiere que lo configuremos nosotros?',
  // es: needs a native read
  'setupHelp.hint':
    'Envíe una foto o un PDF del formulario de registro que usa hoy, y Entrisa configurará sus preguntas y acuerdos a partir de él. El archivo se borra después de {days} días.',
  // es: needs a native read
  'setupHelp.choose': 'Enviar una foto o un PDF',
  // es: needs a native read
  'setupHelp.sending': 'Enviando…',
  // es: needs a native read
  'setupHelp.sent':
    'Enviado a Entrisa. Ahora invite a Entrisa como ayudante en Configuración, Su equipo, para que pueda hacer los cambios.',
  // es: needs a native read
  'setupHelp.team': 'Ir a Su equipo',
  // es: needs a native read
  'setupHelp.formsTitle': 'Formularios enviados para recibir ayuda',
  // es: needs a native read
  'setupHelp.form': 'Enviado el {date} por {name} · se borra el {deletes}',
  // es: needs a native read
  'setupHelp.download': 'Descargar {name}',
  // es: needs a native read
  'setupHelp.tooLarge': 'Ese archivo pasa de 8 MB. Pruebe con una foto o un PDF más pequeño.',
  // es: needs a native read
  'setupHelp.unreadable': 'No se pudo leer ese archivo. Pruebe con una foto o un PDF.',
  // es: needs a native read
  'previous.progress': 'Subiendo {n} de {total}',
  // es: needs a native read
  'previous.uploadedMany': 'Se subieron {n} archivos.',
  // es: needs a native read
  'previous.oneFailed': '{name} no se subió: {reason}',
  // es: needs a native read
  'previous.stopped': 'la carga se detuvo antes de terminar',
  'previous.tryAgain': 'Intentar de nuevo',
  // es: needs a native read
  'nav.invites': 'Invitaciones',
  // es: needs a native read
  'invites.title': 'Invitar a un visitante',
  // es: needs a native read
  'invites.intro':
    'Recibe un correo con un enlace para dar sus datos, firmar los acuerdos y agregar un certificado antes de llegar. En el sitio escanea el código QR y contesta allí las preguntas de salud.',
  // es: needs a native read
  'invites.name': 'Nombre del visitante',
  // es: needs a native read
  'invites.email': 'Correo del visitante',
  // es: needs a native read
  'invites.type': 'Tipo de visitante',
  // es: needs a native read
  'invites.day': 'Día de la visita',
  // es: needs a native read
  'invites.dayHint': 'El enlace funciona hasta el final del día siguiente.',
  // es: needs a native read
  'invites.language': 'Idioma del correo',
  // es: needs a native read
  'invites.send': 'Enviar invitación',
  // es: needs a native read
  'invites.sending': 'Enviando…',
  // es: needs a native read
  'invites.sent': 'Invitación enviada a {email}.',
  // es: needs a native read
  'invites.failed': 'No se envió la invitación. Revise los datos e inténtelo de nuevo.',
  // es: needs a native read
  'invites.nameRequired': 'Escriba su nombre.',
  // es: needs a native read
  'invites.dayInvalid': 'Elija hoy o un día posterior.',
  // es: needs a native read
  'invites.listTitle': 'Invitados',
  // es: needs a native read
  'invites.none': 'No hay nadie invitado para hoy ni para después.',
  // es: needs a native read
  'invites.status.sent': 'Invitación enviada',
  // es: needs a native read
  'invites.status.ready': 'Listo: datos y acuerdos entregados',
  // es: needs a native read
  'invites.status.arrived': 'Llegó',
  // es: needs a native read
  'invites.status.canceled': 'Cancelada',
  // es: needs a native read
  'invites.status.ended': 'Terminada',
  // es: needs a native read
  'invites.cancel': 'Cancelar la invitación de {name}',
  // es: needs a native read
  'invites.openVisit': 'Abrir la visita',
  // es: needs a native read
  'invites.on': '{day} · {type}',
  // es: needs a native read
  'visit.beforeArrival': 'Firmado antes de llegar, con la invitación',
  // Staff emails and Help (decision 0085).
  // es: needs a native read
  'help.button': 'Ayuda',
  // es: needs a native read
  'help.title': '¿Necesita ayuda?',
  // es: needs a native read
  'help.replies':
    'Escríbanos. Respondemos en 1 día hábil, hora de Utah. Los fines de semana no hay respuesta.',
  // es: needs a native read
  'help.email': 'Escribir a {email}',
  // es: needs a native read
  'help.lastError': 'Código del último error: {id}',
  // es: needs a native read
  'help.close': 'Cerrar',
  // es: needs a native read
  'help.subject': 'Ayuda con {site}',
  // es: needs a native read
  'help.mailBody': 'Sitio: {site}\nPágina: {page}\nCódigo del último error: {id}\n\nQué pasó:\n',
  // es: needs a native read
  'help.noError': 'ninguno',
  // Request a feature (decision 0101).
  // es: needs a native read
  'feature.button': 'Sugerir una mejora',
  // es: needs a native read
  'feature.title': 'Sugerir una mejora',
  // es: needs a native read
  'feature.label': '¿Qué haría Entrisa más fácil en su planta?',
  // es: needs a native read
  'feature.left': 'Quedan {n} caracteres',
  // es: needs a native read
  'feature.over': '{n} caracteres de más',
  // es: needs a native read
  'feature.empty': 'Escriba qué haría Entrisa más fácil y luego toque Enviar.',
  // es: needs a native read
  'feature.tooLong': 'Tiene más de {max} caracteres. Acórtelo y luego toque Enviar.',
  // es: needs a native read
  'feature.send': 'Enviar',
  // es: needs a native read
  'feature.sending': 'Enviando…',
  // es: needs a native read
  'feature.cancel': 'Cancelar',
  // es: needs a native read
  'feature.thanks': 'Gracias, leemos cada una.',
  // es: needs a native read
  'feature.offline':
    'No se envió: no hay conexión. Su texto sigue aquí. Revise su conexión y toque Enviar otra vez.',
  // es: needs a native read
  'feature.wait':
    'No se envió: fueron varias en un minuto. Su texto sigue aquí. Espere un minuto y toque Enviar otra vez.',
  // es: needs a native read
  'feature.dailyCap':
    'No se envió: su sitio ya envió todas las sugerencias que puede hoy. Su texto sigue aquí. Cópielo y envíelo mañana, o escríbalo a {email}.',
  // es: needs a native read
  'feature.signedOut': 'No se envió: su sesión terminó. Copie su texto, vuelva a entrar y envíelo.',
  // es: needs a native read
  'feature.failed':
    'No se envió: algo falló de nuestro lado. Su texto sigue aquí. Toque Enviar otra vez o escríbalo a {email}.',
  // es: needs a native read
  'hosts.alertFailed': 'El último aviso a este correo no llegó. Revise el correo.',
  // es: needs a native read
  'onSite.alertFailed': '{host} no recibió el aviso: el correo no se pudo enviar.',
  // es: needs a native read
  'setup.nav.emails': 'Correos',
  // es: needs a native read
  'emails.title': 'Correos',
  // es: needs a native read
  'emails.weekly': 'Resumen semanal para los dueños',
  // es: needs a native read
  'emails.weeklyHint':
    'Cada lunes por la mañana, una línea: los registros de la semana pasada, los avisos a anfitriones enviados y los que fallaron. Debajo, los sellos de los registros de la semana, una copia que queda fuera de Entrisa.',
  // es: needs a native read
  'emails.daily': 'Registro diario del sitio',
  // es: needs a native read
  'emails.dailyHint':
    'Cada mañana, los registros de ayer se envían a un correo: nombres, empresas, tipo de visitante, anfitrión y horas. Nunca las respuestas de salud o seguridad. Los días sin registros no se envía nada. Ese correo no necesita una cuenta de Entrisa, así que quien lo lea verá los nombres de los visitantes.',
  // es: needs a native read
  'emails.dailyTo': 'Enviar el registro a',
  // es: needs a native read
  'emails.dailyStart': 'Empezar el registro diario',
  // es: needs a native read
  'emails.dailyOn': 'Cada mañana, el registro de ayer se envía a',
  // es: needs a native read
  'emails.dailyStop': 'Detener el registro diario',
  // es: needs a native read
  'emails.contractor': 'Avisos de certificados a contratistas',
  // es: needs a native read
  'emails.contractorHint':
    'Cuando el certificado de seguro de un contratista vence en 14 días o menos, recibe un correo con un enlace para subir el nuevo. Puede darse de baja. Los dueños y administradores reciben su propia lista de todas formas.',
  // es: needs a native read
  'paperForm.open': 'Empezar con su formulario actual',
  // es: needs a native read
  'paperForm.openHint':
    'Envíe una foto, un PDF o el texto de una copia en blanco del formulario de registro que usa hoy, y reciba un borrador de sus tipos de visitante, preguntas y acuerdos para revisar.',
  // es: needs a native read
  'paperForm.back': 'Volver a Configuración',
  // es: needs a native read
  'paperForm.backToStart': 'Empezar con su formulario actual',
  // es: needs a native read
  'paperForm.title': 'Empezar con su formulario actual',
  // es: needs a native read
  'paperForm.sendTitle': 'Envíe su formulario',
  // es: needs a native read
  'paperForm.intro':
    'Envíe una copia en blanco del formulario de registro que usa hoy: una foto, un PDF o su texto. Preparamos a partir de él un borrador de sus tipos de visitante, preguntas de sí o no y acuerdos, con sus palabras, y una versión en español. Nada cambia en su sitio hasta que vea la vista previa y agregue cada tipo de visitante.',
  // es: needs a native read
  'paperForm.privacy':
    'Un modelo de IA de Anthropic lee su formulario para preparar el borrador. Borramos el formulario en cuanto el borrador está listo, o si no se puede preparar. El borrador se borra {hours} horas después de enviar el formulario.',
  // es: needs a native read
  'paperForm.blankTitle': 'Envíe solo un formulario en blanco',
  // es: needs a native read
  'paperForm.blankBody':
    'Use una copia que ningún visitante haya llenado: sin nombres, firmas, teléfonos, fechas ni respuestas. Nunca envíe una copia llenada ni las respuestas de nadie a preguntas de salud. Si el formulario muestra los datos de un visitante, lo borramos sin preparar un borrador.',
  // es: needs a native read
  'paperForm.onlyHere':
    'Borramos este formulario en cuanto el borrador estuvo listo. Solo se ve aquí hasta que salga de esta página. El borrador se guarda hasta el {date}.',
  // es: needs a native read
  'paperForm.formDeleted':
    'Borramos su formulario en cuanto el borrador estuvo listo. El borrador se guarda hasta el {date}.',
  // es: needs a native read
  'paperForm.choose': 'Enviar una foto o un PDF',
  // es: needs a native read
  'paperForm.sending': 'Enviando…',
  // es: needs a native read
  'paperForm.paste': 'O pegue el texto de su formulario',
  // es: needs a native read
  'paperForm.draftText': 'Preparar con este texto',
  // es: needs a native read
  'paperForm.tooLarge': 'Ese archivo pasa de 8 MB. Pruebe con una foto o un PDF más pequeño.',
  // es: needs a native read
  'paperForm.unreadableFile': 'No se pudo leer ese archivo. Pruebe con una foto o un PDF.',
  // es: needs a native read
  'paperForm.drafts': 'Sus borradores',
  // es: needs a native read
  'paperForm.source.photo': 'Foto',
  // es: needs a native read
  'paperForm.source.pdf': 'PDF',
  // es: needs a native read
  'paperForm.source.text': 'Texto pegado',
  // es: needs a native read
  'paperForm.state.reading': 'Leyendo…',
  // es: needs a native read
  'paperForm.state.ready': 'Listo para revisar',
  // es: needs a native read
  'paperForm.state.failed': 'Sin borrador',
  // es: needs a native read
  'paperForm.deletes': 'Se borra el {date}',
  // es: needs a native read
  'paperForm.gone':
    'Este borrador ya no está. Los borradores se borran un día después de enviar el formulario.',
  // es: needs a native read
  'paperForm.draftTitle': 'Su borrador',
  // es: needs a native read
  'paperForm.reading': 'Leyendo su formulario. Puede tardar un minuto.',
  // es: needs a native read
  'paperForm.failure.unreadable':
    'No encontramos un formulario de registro en lo que envió. Pruebe con una foto más clara o pegue el texto.',
  // es: needs a native read
  'paperForm.failure.filled_in':
    'Este formulario tiene los datos de un visitante, así que lo borramos sin preparar un borrador. Envíe una copia en blanco.',
  // es: needs a native read
  'paperForm.failure.invalid':
    'No pudimos preparar un borrador que sirva para Entrisa con este formulario. Inténtelo de nuevo o pegue el texto.',
  // es: needs a native read
  'paperForm.failure.unavailable':
    'No se pueden preparar borradores en este momento. Inténtelo de nuevo en unos minutos.',
  // es: needs a native read
  'paperForm.tryAgain': 'Intentar de nuevo',
  // es: needs a native read
  'paperForm.check':
    'Compare cada parte con su formulario. El español se tradujo por usted: pida a una persona que hable español que lo lea antes que sus visitantes.',
  // es: needs a native read
  'paperForm.nativeRead': 'Necesita revisión de un hablante nativo',
  // es: needs a native read
  'paperForm.unsure': 'No estamos seguros:',
  // es: needs a native read
  'paperForm.original': 'Su formulario',
  // es: needs a native read
  'paperForm.photoAlt': 'La foto de su formulario',
  // es: needs a native read
  'paperForm.openPdf': 'Abrir su PDF',
  // es: needs a native read
  'paperForm.questions': 'Preguntas',
  // es: needs a native read
  'paperForm.noQuestions': 'Sin preguntas.',
  // es: needs a native read
  'paperForm.stops': 'Quien responda {answer} no puede entrar y ve: “{message}”',
  // es: needs a native read
  'paperForm.yes': 'Sí',
  // es: needs a native read
  'paperForm.no': 'No',
  // es: needs a native read
  'paperForm.agreements': 'Acuerdos',
  // es: needs a native read
  'paperForm.noAgreements': 'Sin acuerdos.',
  // es: needs a native read
  'paperForm.spanish': 'Versión en español',
  // es: needs a native read
  'paperForm.insurance': 'Pide un certificado de seguro.',
  // es: needs a native read
  'paperForm.preview': 'Vista previa como visitante',
  // es: needs a native read
  'paperForm.previewTitle': 'Lo que ve un visitante',
  // es: needs a native read
  'paperForm.previewLanguage': 'Idioma de la vista previa',
  'paperForm.previewIn.en': 'English',
  'paperForm.previewIn.es': 'Español',
  'paperForm.previewYes.en': 'Yes',
  'paperForm.previewYes.es': 'Sí',
  'paperForm.previewNo.en': 'No',
  'paperForm.previewNo.es': 'No',
  // es: needs a native read
  'paperForm.previewFirst': 'Véalo en vista previa antes de agregarlo.',
  // es: needs a native read
  'paperForm.approve': 'Agregar {name} a su sitio',
  // es: needs a native read
  'paperForm.added': '{name} ya está en su sitio.',
  // es: needs a native read
  'paperForm.edit': 'Cambiarlo',
  // es: needs a native read
  'paperForm.discard': 'Borrar este borrador ahora',
  // The site's safety video (decision 0089).
  // es: needs a native read
  'setup.nav.video': 'Video de seguridad',
  // es: needs a native read
  'video.loadFailed':
    'No cargó la configuración del video de seguridad. Actualice la página para intentarlo de nuevo.',
  // es: needs a native read
  'video.setup.title': 'Video de seguridad',
  // es: needs a native read
  'video.setup.intro':
    'Los visitantes lo ven en su teléfono antes de llegar (desde su invitación) o en la entrada. Un MP4 de hasta {mb} MB, guardado de forma privada. Solo cuenta si el video se ve hasta el final sin adelantarlo.',
  // es: needs a native read
  'video.setup.none': 'Todavía no hay video de seguridad. No se pide a los visitantes ver uno.',
  // es: needs a native read
  'video.setup.current': 'Versión {n}, agregada el {date} ({mb} MB).',
  // es: needs a native read
  'video.setup.choose': 'Elegir un MP4',
  // es: needs a native read
  'video.setup.replace': 'Reemplazar el video',
  // es: needs a native read
  'video.setup.replaceNote':
    'Un video nuevo reemplaza a este. A los visitantes que vieron esta versión se les pide ver la nueva.',
  // es: needs a native read
  'video.setup.remove': 'Quitar',
  // es: needs a native read
  'video.setup.tooLarge': 'Ese video pesa más de {mb} MB. Elija un MP4 más pequeño.',
  // es: needs a native read
  'video.setup.uploading': 'Carga en curso… {percent} %',
  // es: needs a native read
  'video.setup.stalled': 'La carga se detuvo y no terminó. No se cambió nada.',
  'video.setup.tryAgain': 'Intentar de nuevo',
  // es: needs a native read
  'video.setup.captions': 'Subtítulos (opcional, .vtt)',
  // es: needs a native read
  'video.setup.captionsEn': 'Inglés',
  // es: needs a native read
  'video.setup.captionsEs': 'Español',
  // es: needs a native read
  'video.setup.captionsAdded': 'Agregados',
  // es: needs a native read
  'video.setup.captionsNone': 'Ninguno',
  // es: needs a native read
  'video.setup.captionsAdd': 'Agregar subtítulos',
  // es: needs a native read
  'video.setup.captionsReplace': 'Reemplazar subtítulos',
  // es: needs a native read
  'video.setup.removeEn': 'Quitar los subtítulos en inglés',
  // es: needs a native read
  'video.setup.removeEs': 'Quitar los subtítulos en español',
  // es: needs a native read
  'video.setup.atGate': 'Los visitantes también pueden verlo en la entrada',
  // es: needs a native read
  'video.setup.atGateNote':
    'Si está apagado: a quien no lo haya visto se le pide verlo en su teléfono antes de registrarse.',
  // es: needs a native read
  'video.setup.preview': 'Ver el video',
  // es: needs a native read
  'visit.video': 'Video de seguridad visto, versión {n}, {at}',
  // es: needs a native read
  'visit.video.invite': 'En la página de la invitación, antes de llegar',
  // es: needs a native read
  'visit.video.gate': 'En la entrada',
  // es: needs a native read
  'visit.video.earlier': 'En una visita anterior, con el mismo teléfono',
  // es: needs a native read (paper sheets, decision 0087, below)
  'paper.title': 'Hojas en papel',
  'paper.hint':
    'Después de un día en que las personas se registraron en papel, agregue una foto o un PDF de cada hoja. Se guarda con sus registros como respaldo en papel, con una huella, y aparece en el paquete de auditoría aparte de las visitas firmadas. Nunca se cuenta como una visita.',
  // es: needs a native read
  'paper.print': 'Imprimir una hoja en blanco',
  // es: needs a native read
  'paper.empty': 'No se ha agregado ninguna hoja en papel.',
  // es: needs a native read
  'paper.listLabel': 'Hojas en papel agregadas',
  // es: needs a native read
  'paper.covers': 'Del {from} al {to}',
  // es: needs a native read
  'paper.by': 'Agregada el {date} por {name}',
  // es: needs a native read
  'paper.names': '{n} nombres escritos',
  // es: needs a native read
  'paper.noNames': 'No se escribieron nombres',
  // es: needs a native read
  'paper.download': 'Descargar {name}',
  // es: needs a native read
  'paper.dates': 'Días que cubre esta hoja',
  // es: needs a native read
  'paper.from': 'Primer día',
  // es: needs a native read
  'paper.to': 'Último día',
  // es: needs a native read
  'paper.datesInvalid':
    'Indique el primer y el último día; el primero no puede ser después del último.',
  // es: needs a native read
  'paper.datesFuture': 'Una hoja solo puede cubrir días que ya pasaron.',
  // es: needs a native read
  'paper.datesTooLong': 'Una hoja cubre {days} días como máximo. Agregue cada hoja por separado.',
  // es: needs a native read
  'paper.namesLabel': 'Nombres en la hoja (opcional)',
  // es: needs a native read
  'paper.namesHint': 'Uno por línea. Se muestran con la hoja, nunca como visitas.',
  // es: needs a native read
  'paper.namesTooMany': 'Escriba {max} nombres como máximo.',
  // es: needs a native read
  'paper.stays':
    'Una hoja que usted agregue se queda con sus registros hasta que termine su periodo de registros. No se puede quitar, así que revise la foto antes.',
  // es: needs a native read
  'paper.add': 'Agregar hoja en papel',
  // es: needs a native read
  'paper.adding': 'Agregando…',
  // es: needs a native read
  'paper.added': 'Se agregó la hoja en papel.',
  // es: needs a native read
  'paper.tooLarge': 'Ese archivo pasa de 8 MB. Pruebe con una foto o un PDF más pequeño.',
  // es: needs a native read
  'paper.unreadable': 'No se pudo leer ese archivo. Pruebe con una foto o un PDF.',
  // es: needs a native read (decision 0110)
  'paper.read': 'Leer los nombres de esta hoja',
  // es: needs a native read (decision 0110)
  'paper.reading': 'Leyendo la hoja…',
  // es: needs a native read (decision 0110)
  'paper.readManual': 'No se pudieron leer los nombres de esta hoja. La hoja se queda como está.',
  // es: needs a native read (decision 0110)
  'paper.readWaiting': 'Revisar los nombres leídos',
  // es: needs a native read (decision 0110)
  'paper.scannedOne': '1 fila confirmada',
  // es: needs a native read (decision 0110)
  'paper.scannedMany': '{n} filas confirmadas',
  // es: needs a native read (decision 0110)
  'paper.seeRows': 'Ver las filas',
  // es: needs a native read (decision 0110)
  'paper.searchLabel': 'Buscar en los registros en papel escaneados',
  // es: needs a native read (decision 0110)
  'paper.searchHint':
    'Nombres, empresas y anfitriones confirmados de estas hojas. Las visitas firmadas están en el Registro de visitas.',
  // es: needs a native read (decision 0110)
  'paper.searchButton': 'Buscar',
  // es: needs a native read (decision 0110)
  'paper.searchShort': 'Escriba al menos 2 letras.',
  // es: needs a native read (decision 0110)
  'paper.searchNone': 'Ningún registro en papel escaneado coincide.',
  // es: needs a native read (decision 0110)
  'paper.searchResults': 'Registros en papel escaneados encontrados',
  // es: needs a native read (decision 0110)
  'scan.back': 'Volver a Hojas en papel',
  // es: needs a native read (decision 0110)
  'scan.title': 'Nombres en una hoja en papel',
  // es: needs a native read (decision 0110)
  'scan.covers': 'La hoja del {days}',
  // es: needs a native read (decision 0110)
  'scan.sheet': 'La hoja',
  // es: needs a native read (decision 0110)
  'scan.sheetAlt': 'Foto de la hoja de registro en papel',
  // es: needs a native read (decision 0110)
  'scan.openSheet': 'Abrir la hoja en tamaño completo',
  // es: needs a native read (decision 0110)
  'scan.pdfNote': 'Si el PDF no se ve aquí, ábralo junto a esta página.',
  // es: needs a native read (decision 0110)
  'scan.rows': 'Filas',
  // es: needs a native read (decision 0110)
  'scan.check':
    'Revise cada fila con la hoja. Lo que no se pudo leer quedó en blanco: escriba lo que dice la hoja o déjelo vacío. Nada se guarda hasta que usted confirme.',
  // es: needs a native read (decision 0110)
  'scan.unclear': 'No se pudo leer, revise la hoja',
  // es: needs a native read (decision 0110)
  'scan.row': 'Fila {n}',
  // es: needs a native read (decision 0110)
  'scan.date': 'Fecha',
  // es: needs a native read (decision 0110)
  'scan.name': 'Nombre del visitante',
  // es: needs a native read (decision 0110)
  'scan.company': 'Empresa',
  // es: needs a native read (decision 0110)
  'scan.host': 'Anfitrión',
  // es: needs a native read (decision 0110)
  'scan.timeIn': 'Hora de entrada',
  // es: needs a native read (decision 0110)
  'scan.timeOut': 'Hora de salida',
  // es: needs a native read (decision 0110)
  'scan.remove': 'Quitar la fila {n}',
  // es: needs a native read (decision 0110)
  'scan.addRow': 'Agregar una fila',
  // es: needs a native read (decision 0110)
  'scan.confirm': 'Confirmar estas filas',
  // es: needs a native read (decision 0110)
  'scan.confirming': 'Confirmando…',
  // es: needs a native read (decision 0110)
  'scan.confirmed': 'Se confirmaron las filas.',
  // es: needs a native read (decision 0110)
  'scan.label': 'Registro en papel escaneado (no firmado digitalmente en Entrisa)',
  // es: needs a native read (decision 0110)
  'scan.labelNote':
    'Se guarda con esta hoja y aparece en el paquete de auditoría aparte de las visitas. Nunca se cuenta como visita.',
  // es: needs a native read (decision 0110)
  'scan.confirmedBy': 'Confirmado el {date} por {name}',
  // es: needs a native read (decision 0110)
  'scan.change': 'Cambiar las filas',
  // es: needs a native read (decision 0110)
  'scan.cancel': 'Cancelar',
  // es: needs a native read (decision 0110)
  'scan.none': 'Todavía no hay filas confirmadas de esta hoja.',
  // es: needs a native read (decision 0110)
  'scan.typeRows': 'Escribir las filas usted mismo',
  // es: needs a native read (decision 0110)
  'scan.noRows': 'Sin filas. Al confirmar se guarda que esta hoja no tiene ninguna.',
  // es: needs a native read (decision 0110)
  'scan.needName': 'Fila {n}: agregue el nombre o quite la fila.',
  // es: needs a native read (decision 0110)
  'scan.needDate': 'Fila {n}: agregue la fecha, un día que cubra esta hoja.',
  // es: needs a native read (decision 0110)
  'scan.gone': 'No se encontró esta hoja en papel.',
  // es: needs a native read (decision 0110)
  'scan.listLabel': 'Filas confirmadas de esta hoja',
  // es: needs a native read
  'locations.title': 'Ubicaciones',
  // es: needs a native read
  'locations.hint': 'Cada ubicación tiene su propio código QR. Su plan se cobra por ubicación.',
  // es: needs a native read
  'locations.countOne': '{n} ubicación',
  // es: needs a native read
  'locations.countMany': '{n} ubicaciones',
  // es: needs a native read
  'locations.added': 'Agregada el {date}',
  // es: needs a native read
  'locations.poster': 'Cartel QR',
  // es: needs a native read
  'locations.posterOf': 'Cartel QR de {name}',
  // es: needs a native read
  'locations.add': 'Agregar una ubicación',
  // es: needs a native read
  'locations.newTitle': 'Nueva ubicación',
  // es: needs a native read
  'locations.name': 'Nombre de la ubicación',
  // es: needs a native read
  'locations.sameSetup':
    'Usa los tipos de visitante, acuerdos, reglas y video de seguridad de este sitio, y tiene su propio código QR.',
  // es: needs a native read
  'locations.continue': 'Continuar',
  // es: needs a native read
  'locations.cancel': 'Cancelar',
  // es: needs a native read
  'locations.confirmTitle': 'Revise antes de agregar',
  // es: needs a native read
  'locations.confirmMonth':
    '¿Agregar {name}? Su plan pasa de {from} a {to}: {total} al mes. Stripe agrega {prorated} por el resto de este período de facturación en su próxima factura.',
  // es: needs a native read
  'locations.confirmYear':
    '¿Agregar {name}? Su plan pasa de {from} a {to}: {total} al año. Stripe agrega {prorated} por el resto de este período de facturación en su próxima factura.',
  // es: needs a native read
  'locations.confirmTrialMonth':
    '¿Agregar {name}? Su plan pasa de {from} a {to}: {total} al mes, a partir del primer cobro después de que termine su prueba gratis el {date}. No se cobra nada ahora.',
  // es: needs a native read
  'locations.confirmTrialYear':
    '¿Agregar {name}? Su plan pasa de {from} a {to}: {total} al año, a partir del primer cobro después de que termine su prueba gratis el {date}. No se cobra nada ahora.',
  // es: needs a native read
  'locations.confirmEnds':
    'Su plan está programado para terminar el {date}. Agregar una ubicación no cambia eso.',
  // es: needs a native read
  'locations.confirmNone':
    '¿Agregar {name}? No se cobra nada ahora. Su plan se cobra por ubicación, así que cuando empiece contará {count}.',
  // es: needs a native read
  'locations.confirmAdd': 'Agregar ubicación',
  // es: needs a native read
  'locations.adding': 'Agregando…',
  // es: needs a native read
  'locations.done': 'Se agregó {name}.',
  // es: needs a native read
  'locations.newTotalMonth': 'Su plan ahora es de {total} al mes.',
  // es: needs a native read
  'locations.newTotalYear': 'Su plan ahora es de {total} al año.',
  // es: needs a native read
  'locations.printPoster': 'Imprimir el cartel QR de {name}',
  // es: needs a native read
  'locations.addAnother': 'Agregar otra ubicación',
  // es: needs a native read
  'locations.previewFailed': 'No se pudo revisar su plan: {reason}. No se agregó nada.',
  // es: needs a native read
  'locations.addFailed': 'No se pudo agregar la ubicación: {reason}. Inténtelo de nuevo.',
  // Per-location permissions (decision 0106).
  // es: needs a native read
  'team.locations': 'Ubicaciones',
  // es: needs a native read
  'team.locationsOf': 'Ubicaciones de {name}',
  // es: needs a native read
  'team.allLocations': 'Todas las ubicaciones',
  // es: needs a native read
  'team.someLocations': 'Ubicaciones específicas',
  // es: needs a native read
  'team.pickLocation': 'Marque al menos una ubicación.',
  // es: needs a native read
  'team.changeLocations': 'Cambiar las ubicaciones de {name}',
  // es: needs a native read
  'team.saveLocations': 'Guardar ubicaciones',
  // es: needs a native read
  'team.atLocations': 'Ubicaciones: {names}',
  // es: needs a native read
  'onSite.yourLocations': 'Sus ubicaciones: {names}',
  // es: needs a native read
  'rollCall.yourLocations':
    'Usted ve a las personas de sus ubicaciones: {names}. Alguien con todas las ubicaciones termina el pase de lista.',
  // es: needs a native read
  'setup.someLocations':
    'Usted tiene algunas de las ubicaciones ({names}). Los cambios aquí aplican a todas las ubicaciones, así que los hace un propietario o un administrador con todas las ubicaciones.',
  // Setup, Recomendar una planta (decision 0098).
  // es: needs a native read
  'refer.title': 'Recomendar una planta',
  // es: needs a native read
  'refer.intro':
    'Cuando una planta que usted recomiende se convierta en cliente de pago, ambos reciben un mes gratis por una ubicación como crédito en su próxima factura.',
  // es: needs a native read
  'refer.capLine': 'Puede ganar hasta {cap} meses gratis por año calendario.',
  // es: needs a native read
  'refer.cashLine': 'Los créditos no son dinero en efectivo y no se pueden cambiar por dinero.',
  // es: needs a native read
  'refer.terms': 'Condiciones del programa de recomendaciones (en inglés)',
  // es: needs a native read
  'refer.link': 'Su enlace para recomendar',
  // es: needs a native read
  'refer.copy': 'Copiar enlace',
  // es: needs a native read
  'refer.copied': 'Copiado',
  // es: needs a native read
  'refer.selectHint': 'No se pudo copiar aquí. El enlace está seleccionado: cópielo del cuadro.',
  // es: needs a native read
  'refer.counts.referred': 'Sitios recomendados',
  // es: needs a native read
  'refer.counts.paying': 'Ya pagan',
  // es: needs a native read
  'refer.counts.months': 'Meses gratis este año',
  // es: needs a native read
  'refer.monthsOf': '{n} de {cap}',
  // es: needs a native read
  'refer.sitesTitle': 'Sitios que recomendó',
  // es: needs a native read
  'refer.none': 'Todavía no se ha registrado ningún sitio con su enlace.',
  // es: needs a native read
  'refer.siteLine': 'Sitio registrado el {date}',
  // es: needs a native read
  'refer.status.signed_up': 'Registrado',
  // es: needs a native read
  'refer.status.in_trial': 'En prueba',
  // es: needs a native read
  'refer.status.credit_added': 'Crédito agregado',
  // es: needs a native read
  'refer.status.paying_no_credit': 'Paga, sin crédito (límite anual)',
  // es: needs a native read
  'refer.status.not_eligible': 'No elegible',
  // es: needs a native read
  'refer.status.refunded': 'Reembolsado',
};
