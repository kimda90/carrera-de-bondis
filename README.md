# Carrera de Bondis

Manejá el colectivo de la línea 60 desde Constitución hasta Retiro. El recorrido arcade tiene 3 km y cuatro paradas. La avenida, sus calles laterales y la Diagonal Norte siguen el trazado del [Callejero de Buenos Aires](https://data.buenosaires.gob.ar/dataset/calles), con distancias adaptadas al juego.

## Cómo jugar

1. Elegí **Empezar carrera** o presioná **Enter**.
2. Acelerá con **W**, doblá con **A** y **D**, y frená con **S**. Mantené ambos pedales apretados para dar marcha atrás.
3. Seguí la línea amarilla del minimapa. La flecha blanca marca tu posición. Podés circular por las calles laterales, las veredas y la plaza. Cada salida del recorrido cuesta puntos.
4. Tenés 20 segundos para llegar a cada parada. Frená dentro de la zona amarilla cuando el reloj se acerque a cero. Tenés un margen de tres segundos antes o después del horario. Llegar temprano, llegar tarde y saltear una parada cuestan puntos.
5. Dejá bajar y subir a los pasajeros. Podés salir antes. Cada persona que quede pendiente reduce el puntaje.
6. Llegá a Retiro para cerrar la carrera. Podés terminar aunque hayas perdido puntos o salteado paradas.

Sumá puntos con los pasajeros, las paradas completas y las llegadas a horario. Pasar cerca de un vehículo, un peatón o un poste también suma. Encadená acciones con menos de seis segundos entre ellas para multiplicar los puntos hasta por ocho. Los choques, las infracciones y los desvíos cortan el combo.

Los vehículos cambian de carril y velocidad. Los pasajeros agregan peso al colectivo. Con más gente a bordo, empezá a frenar antes.

También podés manejar con las flechas. Tocá bocina con **H** y pausá con **Esc**. En pantallas táctiles, usá las flechas y los pedales. El navegador guarda tu mejor puntaje.

## Cómo correr con amigos

1. Escribí tu nombre, elegí **Crear sala** y compartí el código de seis caracteres. El navegador recuerda tu nombre para la próxima partida.
2. Tus amigos ingresan el código y eligen **Entrar**. Pueden correr entre dos y ocho personas.
3. Cuando todos hayan cargado el recorrido, elegí **Largar juntos**. La cuenta regresiva aparece en todas las pantallas.

En el inicio, escribí en **Chat de sala** después de crear una sala o unirte a una. Presioná **Enter** para enviar el mensaje. Quienes se sumen pueden leer los últimos 40 mensajes. Durante la carrera, presioná **T** o tocá el botón de chat para abrir la misma conversación. Cerrala con **Esc** o **Cerrar** para volver a manejar. La carrera sigue mientras escribís.

Todos ven el mismo tránsito y los colectivos pueden chocar entre sí. Cada jugador tiene su puntaje y su reloj de parada. Entre quienes llegan a Retiro, gana el mayor puntaje. En caso de empate, gana quien haya llegado antes.

El anfitrión mantiene la pestaña abierta durante la carrera. Si un invitado sale, los demás pueden seguir. Cuando termina la ronda, el anfitrión puede volver a la sala y dar una nueva largada.

## Cómo jugar en tu computadora

Usá Node.js 20.19 o superior de la serie 20, o Node.js 22.12 o superior.

```sh
npm ci
npm run dev
```

Abrí la dirección local que muestra Vite. Para probar la física, ejecutá `npm test`. Para generar la versión estática en `dist/`, ejecutá `npm run build`.

Three.js dibuja el circuito en 3D. Cannon-es calcula el movimiento y los choques. Si WebGL no está disponible, el juego dibuja la carrera con Canvas y mantiene la misma física. La ilustración de la largada se generó con ImageGen.
