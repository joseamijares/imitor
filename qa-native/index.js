import React from 'react';
import {registerRootComponent} from 'expo';
import {Text, View} from 'react-native';
import {Canvas, Circle} from '@shopify/react-native-skia';
import {openDatabaseSync} from 'expo-sqlite';
const db = openDatabaseSync('imitor-qa.db');
const result = db.getFirstSync('SELECT 42 AS answer');
function App() {
  return <View style={{flex:1, backgroundColor:'white',padding:40,paddingTop:120}}>
    <Text style={{fontSize:25,color:'#111'}}>SQLite result {result.answer}</Text>
    <Canvas style={{width:200,height:200}}><Circle cx={90} cy={90} r={60} color="#e41a71" /></Canvas>
  </View>;
}
registerRootComponent(App);
