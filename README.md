# Carrera de Bondis

Manejá el 60 por la 9 de Julio, desde Constitución hasta Retiro. Tenés cuatro paradas obligatorias en un recorrido de 3 km inspirado en Buenos Aires. Los edificios y las distancias entre esquinas están adaptados al juego.

## Cómo jugar

1. Elegí **Largar** o apretá **Enter**.
2. Acelerá con **W** y doblá con **A** y **D**. Un toque corto sirve para corregir el rumbo.
3. Cuando te acerques a una parada, arrimate al cordón derecho y frená con **S** dentro de la zona amarilla.
4. Esperá a que baje y suba la gente. Cada parada completa te da más tiempo.
5. Después de la cuarta parada, seguí hasta la llegada en Retiro.

También podés manejar con las flechas. Tocá bocina con **H** y poné pausa con **Esc**. En el celu tenés pedales y dirección en la pantalla. El juego guarda tu mejor marca en el navegador.

## Cómo correrlo en tu compu

Usá Node.js 20.19 o superior de la serie 20, o Node.js 22.12 o superior.

```sh
npm ci
npm run dev
```

Abrí la dirección local que muestra Vite. Para probar la física, ejecutá `npm test`. Para generar la versión estática en `dist/`, ejecutá `npm run build`.

Three.js dibuja el circuito en 3D. Cannon-es calcula el movimiento y los choques. Si WebGL no arranca, el juego dibuja la carrera con Canvas y mantiene la misma física. La ilustración de la largada se generó con ImageGen.
