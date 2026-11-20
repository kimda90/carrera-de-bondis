# Carrera de Bondis

Manejá el colectivo de la línea 60 por la avenida 9 de Julio, desde Constitución hasta Retiro. El recorrido tiene 3 km, cuatro paradas y siete cruces con semáforo. De los 85 vehículos de tránsito, 14 circulan por calles transversales. En la avenida, los autos aparecen en grupos. Entre los vehículos hay ambulancias, patrulleros y autobombas. Otros cuatro colectivos también cubren las paradas.

## Cómo jugar

1. Elegí **Empezar carrera** o presioná **Enter**.
2. Acelerá con **W** y doblá con **A** y **D**. Un toque corto sirve para corregir el rumbo.
3. Frená antes de la línea blanca si el semáforo está en rojo. Cedé el paso a los peatones y esperá el verde.
4. En cada parada, frená con **S** dentro de la zona amarilla, junto al cordón derecho. Los pasajeros bajan y suben de a uno.
5. Acelerá cuando quieras salir. Si quedan personas por subir o bajar, perdés dos segundos por cada una. Completá el servicio para sumar tiempo.
6. Anticipá la frenada cuando lleves más pasajeros. Cada persona a bordo suma 75 kg y aumenta la distancia que necesita el colectivo para detenerse.

También podés manejar con las flechas. Tocá bocina con **H** y pausá la carrera con **Esc**. En el celular podés usar los controles de la pantalla. El juego guarda tu mejor marca en el navegador.

Todos los vehículos pueden chocar entre sí. A igual velocidad, una autobomba empuja más que un auto. Los pasajeros también cambian el peso de los otros colectivos.

Los choques descuentan tiempo según la intensidad del impacto. Cruzar en rojo o sin respetar la prioridad peatonal cuesta cuatro segundos. Si completás una parada después de un tramo sin choques ni infracciones, ganás cuatro segundos adicionales. La marca final suma las penalizaciones al tiempo de recorrido y descuenta los bonos por buen manejo.

## Cómo correr con amigos

1. Elegí **Crear sala** y compartí el código de seis caracteres.
2. Tus amigos ingresan el código y eligen **Entrar**. Pueden correr entre dos y ocho personas.
3. Cuando todos hayan cargado el recorrido, elegí **Largar juntos**. La cuenta regresiva aparece en todas las pantallas.

Todos ven el mismo tránsito y los colectivos pueden chocar entre sí. Cada jugador atiende sus paradas y tiene su propio tiempo restante. Al llegar a Retiro, gana quien tenga la mejor marca después de aplicar las penalizaciones y los bonos.

El anfitrión mantiene la pestaña abierta durante la carrera. Si un invitado sale, los demás pueden seguir. Cuando termina la ronda, el anfitrión puede volver a la sala y dar una nueva largada.

## Cómo jugar en tu computadora

Usá Node.js 20.19 o superior de la serie 20, o Node.js 22.12 o superior.

```sh
npm ci
npm run dev
```

Abrí la dirección local que muestra Vite. Para probar la física, ejecutá `npm test`. Para generar la versión estática en `dist/`, ejecutá `npm run build`.

Three.js dibuja el circuito en 3D. Cannon-es calcula el movimiento y los choques. Si WebGL no está disponible, el juego dibuja la carrera con Canvas y mantiene la misma física. La ilustración de la largada se generó con ImageGen.
