# Stock · Lita Pack & 3D

App instalable para el stock del local (filamentos, descartables, productos 3D). Se abre en `https://nicosn91.github.io/Stock/`.

- Lee y escribe en la planilla «Gestión del local» (hojas Stock, Movimientos de stock y Pedidos). Nadie tiene que abrir la planilla.
- Usa el mismo servidor (Apps Script) que la asistencia: mismos PIN y misma clave del local. El código del servidor está en `apps-script/Stock.gs`; va como un archivo más en el proyecto de Apps Script de la asistencia, y en `doPost` de `Code.gs` hay una línea que le pasa todas las acciones que empiezan con `stock`.
- En una PC que ya tiene la app de asistencia conectada no hay que configurar nada (comparten la conexión). Si no, botón «Conexión» abajo.
- Modo dueño: PIN propio que crea la función `crearPinDuenoStock()` en Apps Script. Permite cargar y editar productos y corregir por conteo.
- Filamento: se cuenta por bobina cerrada. «Abrí una bobina» la descuenta (pasa a en uso).
