stages {
    stage("准备工程与刷写文件") {
        steps {
            runjs("scripts/entry.js", "prepare")
        }
    }
    stage("准备工程打包输入") {
        steps {
            runjs("scripts/entry.js", "preparePacking")
        }
    }
    stage("加载固定刷写目录") {
        steps {
            runjs("scripts/entry.js", "loadFixedDirectory")
        }
    }
    stage("核验工具并打开任务工程") {
        steps {
            runjs("scripts/entry.js", "openTool")
        }
    }
    stage("重建模块与编译") {
        steps {
            runjs("scripts/entry.js", "configureModules")
        }
    }
    stage("汇总各目标结果") {
        steps {
            runjs("scripts/entry.js", "collectResults")
        }
    }
}
post {
    always {
        stage("停止测量并关闭软件") {
            steps {
                runjs("scripts/entry.js", "cleanup")
            }
        }
    }
}
