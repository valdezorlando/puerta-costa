"use strict";

// Este punto de entrada heredado ejecutaba un servidor SQLite con rutas
// operativas sin autenticación y servía la raíz del repositorio.
// Se conserva el archivo para evitar una eliminación abrupta, pero se
// impide arrancarlo accidentalmente. El servidor vigente es PostgreSQL.
if (require.main === module) {
  console.error(
    "El servidor SQLite heredado está deshabilitado por seguridad. " +
    "Iniciá Puerta Costa con: npm start"
  );
  process.exitCode = 1;
}
