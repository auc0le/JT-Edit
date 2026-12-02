    // Function to save pixel data to a .jt file
    function saveToFile() {
      if (selectedFormat != "png") {
        const jsonData = generateJsonData();
        const blob = new Blob([JSON.stringify(jsonData)], {
            type: 'application/json'
        });
        const fileName = jtFileName; // Change 'your-file-name' to your desired file name
        saveAs(blob, fileName);
      }else{
        if (currentMode == 'static'){
          savePixelArrayAsImage(imageFileName, currentFrameIndex);
        }else{
          // One PNG per frame, spaced out so the browser accepts every download
          const base = animationFileName.split(".")[0];
          const ext = animationFileName.split(".")[1];
          for (let i=0;i<totalFrames;i++){
            const name = base + "_" + (i < 10 ? "0" : "") + i.toString() + "." + ext;
            setTimeout(() => savePixelArrayAsImage(name, i), i * 120);
          }//for
        }//endif
      }//png format
    }//saveToFile

    // Function to generate JSON data for .jt file
    function generateJsonData() {
       
      let graffitiDataArray;
      
      if (colorFormat === '24bit') {
        // Generate Type 2 (24-bit RGB) data array
        graffitiDataArray = generateType2DataArray();
      } else {
        // Generate Type 1 (3-bit indexed) data array using existing logic.
        // The bit-plane arrays are rebuilt from the live frames only (stale entries
        // from a previously loaded or deleted frame would corrupt the file).
        redBinaryArray.length = 0; greenBinaryArray.length = 0; blueBinaryArray.length = 0;
        var tempFrameIndex = currentFrameIndex
        if (currentMode == "static") {
          currentFrameIndex=0;updateTextDisplay();
        }else{
          for (var i=0;i<totalFrames;i++){currentFrameIndex=i;updateTextDisplay();}
        }
        currentFrameIndex = tempFrameIndex 
        graffitiDataArray = [...redBinaryArray.flat(), ...greenBinaryArray.flat(), ...blueBinaryArray.flat()];
      }
      
      let jsonData = "";

        if (selectedFormat == "v1") {

            if (currentMode == "static") {
                jsonData = {
                    graffitiData:   graffitiDataArray,
                    graffitiType:   graffitiType,
                    mode:           mode,
                    pixelHeight:    pixelHeight,
                    pixelWidth:     pixelWidth,
                    speed:          speed,
                    stayTime:       stayTime
                };
            } else if (currentMode == "animation") {
                jsonData = {
                    aniData:        graffitiDataArray,
                    aniType:        aniType,
                    delays:         delays,
                    frameNum:       totalFrames,  
                    pixelHeight:    pixelHeight,
                    pixelWidth:     pixelWidth
                };
            }

        } else if (selectedFormat == "v2") {
            
            if (currentMode == "static") {
                jsonData = {
                    speed:          speed,
                    mode:           mode,
                    pixelHeight:    pixelHeight,
                    stayTime:       stayTime,
                    graffitiData:   graffitiDataArray,
                    pixelWidth:     pixelWidth,
                    graffitiType:   graffitiType
                };
            } else if (currentMode == "animation") {
                jsonData = {
                    pixelWidth:     pixelWidth,
                    aniData:        graffitiDataArray,
                    frameNum:       totalFrames,  
                    delays:         delays,
                    aniType:        aniType,
                    pixelHeight:    pixelHeight
                    
                };                
            }
        }

        return [{
            data: jsonData,
            dataType: dataType
        }];

    }
// Function to save pixel array as image
function savePixelArrayAsImage(fn, frameIndex) {
  var row,col,i,j
  if (frameIndex === undefined) frameIndex = currentFrameIndex;

  var tempCanvas = document.createElement('canvas');
  var tempCtx = tempCanvas.getContext('2d');
  tempCanvas.width = selectedSize.split('x')[1] 
  tempCanvas.height = selectedSize.split('x')[0]
  //var imgData = {width:tempCanvas.width, height:tempCanvas.height, data: new Uint8ClampedArray(tempCanvas.width*tempCanvas.height*4) }
  var imgData = tempCtx.createImageData(tempCanvas.width, tempCanvas.height);

  var dataIndex=0;
  var pixelArray = pixelArrayFrames[frameIndex]

  //populate RGBA imgData[width:w, height:h, data:red,grn,blu,alph].data array from pixelArray[row][col]
  for (row=0;row<pixelArray.length;row++){
    for (col=0;col<pixelArray[0].length;col++){
      imgData.data[dataIndex] = pixarrToRgb(pixelArray[row][col])[0] //red
      imgData.data[dataIndex+1] = pixarrToRgb(pixelArray[row][col])[1] //green
      imgData.data[dataIndex+2] = pixarrToRgb(pixelArray[row][col])[2] //blue
      imgData.data[dataIndex+3] = 255                                  //alpha
      dataIndex+=4                                                     
    }
  }  
  tempCtx.putImageData(imgData, 0, 0);
  //save image
  var MIME_TYPE = "image/png";
  var imgURL = tempCanvas.toDataURL(MIME_TYPE);
  var dlLink = document.createElement('a');
  dlLink.download = fn;
  dlLink.href = imgURL;
  dlLink.dataset.downloadurl = [MIME_TYPE, dlLink.download, dlLink.href].join(':');
  document.body.appendChild(dlLink);
  dlLink.click();
  document.body.removeChild(dlLink);
}

// Function to generate Type 2 (24-bit RGB) data array
function generateType2DataArray() {
  let dataArray = [];
  
  if (currentMode === "static") {
    // Static image - single frame
    const frame = pixelArrayFrames[0];
    dataArray = generateType2FrameData(frame);
  } else if (currentMode === "animation") {
    // Animation - multiple frames
    for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
      const frame = pixelArrayFrames[frameIndex];
      const frameData = generateType2FrameData(frame);
      dataArray = dataArray.concat(frameData);
    }
  }
  
  return dataArray;
}

// Function to generate Type 2 data for a single frame
function generateType2FrameData(frame) {
  const frameHeight = frame.length;
  const frameWidth = frame[0].length;
  let dataArray = [];
  
  // Type 2 (24-bit) data is column-major for every panel size, like the 3-bit format:
  // each column top to bottom, columns left to right, 3 bytes (R, G, B) per pixel (issue #9)
  for (let col = 0; col < frameWidth; col++) {
    for (let row = 0; row < frameHeight; row++) {
      const rgb = hexToRgb(frame[row][col]);
      dataArray.push(rgb.r, rgb.g, rgb.b);
    }
  }
  
  return dataArray;
}

// Function to convert hex color to RGB values
// [r, g, b] for the PNG exporter (savePixelArrayAsImage); unknown values export as black
function pixarrToRgb(hex) {
  const rgb = hexToRgb(hex);
  return rgb ? [rgb.r, rgb.g, rgb.b] : [0, 0, 0];
}

function hexToRgb(hex) {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return result ? {
    r: parseInt(result[1], 16),
    g: parseInt(result[2], 16),
    b: parseInt(result[3], 16)
  } : null;
}
